const Order = require('./order.model');
const Cart = require('../cart/cart.model');
const Product = require('../product/product.model');
const Payment = require('../payment/payment.model');
const User = require('../user/user.model');
const cashfreeService = require('../../config/cashfree');
const generateOrderId = require('../../utils/generateOrderId');
const emailService = require('../../utils/emailService');
const { successResponse, errorResponse } = require('../../utils/responseFormatter');
const { generateInvoice } = require('../../utils/invoiceGenerator');
const mongoose = require('mongoose');

const orderController = {
  // Create order (checkout)
  async createOrder(req, res, next) {
    try {
      const { addressId, buyNowItem } = req.body;

      let orderItems = [];
      let totalAmount = 0;

      if (buyNowItem && buyNowItem.productId && buyNowItem.quantity) {
        // Buy Now flow — single product, bypass cart
        const product = await Product.findById(buyNowItem.productId);
        if (!product || !product.isActive) {
          return errorResponse(res, 'Product is not available', 400);
        }

        let price = product.discountPrice || product.price;
        let variantAttributesSnapshot = null;

        if (buyNowItem.variantId && product.hasVariants) {
          const variant = product.variants.id(buyNowItem.variantId);
          if (!variant) {
            return errorResponse(res, 'Product variant not found', 404);
          }
          if (variant.stock < buyNowItem.quantity) {
            return errorResponse(res, `Insufficient stock for ${product.name} variant`, 400);
          }
          price = variant.discountPrice || variant.price;
          variantAttributesSnapshot = variant.attributes;
        } else if (product.stock < buyNowItem.quantity) {
          return errorResponse(res, `Insufficient stock for ${product.name}`, 400);
        }

        totalAmount = price * buyNowItem.quantity;

        orderItems.push({
          productId: product._id,
          variantId: buyNowItem.variantId || null,
          variantAttributesSnapshot,
          nameSnapshot: product.name,
          priceSnapshot: price,
          quantity: buyNowItem.quantity,
          vendorId: product.vendorId
        });
      } else {
        // Standard cart-based checkout
        const cart = await Cart.findOne({ userId: req.user.userId }).populate('items.productId');
        if (!cart || cart.items.length === 0) {
          return errorResponse(res, 'Cart is empty', 400);
        }

        for (const item of cart.items) {
          const product = item.productId;

          if (!product || !product.isActive) {
            throw new Error(`Product ${item.productId} is not available`);
          }

          let price = product.discountPrice || product.price;
          let stock = product.stock;
          let variantAttributesSnapshot = null;

          if (item.variantId && product.hasVariants) {
            const variant = product.variants.id(item.variantId);
            if (variant) {
              price = variant.discountPrice || variant.price;
              stock = variant.stock;
              variantAttributesSnapshot = variant.attributes;
            }
          }

          if (stock < item.quantity) {
            throw new Error(`Insufficient stock for ${product.name}`);
          }

          totalAmount += price * item.quantity;

          orderItems.push({
            productId: product._id,
            variantId: item.variantId || null,
            variantAttributesSnapshot,
            nameSnapshot: product.name,
            priceSnapshot: price,
            quantity: item.quantity,
            vendorId: product.vendorId
          });
        }
      }

      // Get user with address
      const user = await User.findById(req.user.userId);
      const address = user.addresses.id(addressId);
      if (!address) {
        return errorResponse(res, 'Address not found', 400);
      }

      // Add shipping charges
      const shippingFee = totalAmount > 999 ? 0 : 99;
      totalAmount += shippingFee;

      // Validate phone before calling Cashfree
      const phone = address.phone?.replace(/\D/g, '');
      if (!phone || phone.length < 10) {
        return errorResponse(res, 'Please update your phone number in your address. A valid 10-digit phone number is required for payment.', 400);
      }

      // Generate orderId ONCE — used for both Cashfree and DB (must match for webhook/status lookups)
      const orderId = generateOrderId();

      // Create Cashfree order
      let cashfreeOrder;
      try {
        cashfreeOrder = await cashfreeService.createOrder({
          orderId,
          amount: totalAmount,
          customerName: user.name,
          customerEmail: user.email,
          customerPhone: phone.slice(-10)
        });
      } catch (paymentError) {
        return errorResponse(res, paymentError.message || 'Payment gateway error. Please try again.', 400);
      }

      // Create order in DB
      const order = await Order.create({
        orderId,
        userId: req.user.userId,
        items: orderItems,
        totalAmount,
        statusHistory: [{
          status: 'PLACED',
          timestamp: new Date(),
          comment: 'Order placed successfully'
        }],
        addressSnapshot: {
          name: address.name,
          phone: address.phone,
          addressLine1: address.addressLine1,
          addressLine2: address.addressLine2,
          city: address.city,
          state: address.state,
          pincode: address.pincode
        }
      });

      // Save payment record
      await Payment.create({
        orderId,
        cashfreeOrderId: cashfreeOrder.order_id,
        amount: totalAmount,
        status: 'PENDING'
      });

      successResponse(res, {
        orderId,
        paymentSessionId: cashfreeOrder.payment_session_id,
        amount: totalAmount
      }, 'Order created successfully');
    } catch (error) {
      next(error);
    }
  },

  // Cashfree webhook handler
  async handleWebhook(req, res, next) {
    try {
      const signature = req.headers['x-webhook-signature'];

      // Verify webhook signature
      const isValid = cashfreeService.verifyWebhookSignature(signature, req.body);
      if (!isValid) {
        return errorResponse(res, 'Invalid webhook signature', 401);
      }

      const { order_id, order_status } = req.body.data;

      // Find payment record
      const payment = await Payment.findOne({ cashfreeOrderId: order_id });
      if (!payment) {
        return errorResponse(res, 'Payment not found', 404);
      }

      // Update payment status
      payment.status = order_status === 'PAID' ? 'SUCCESS' : 'FAILED';
      payment.rawResponse = req.body;
      await payment.save();

      if (order_status === 'PAID') {
        // Update order payment status — only if not already processed (idempotency guard)
        const order = await Order.findOne({ orderId: payment.orderId });
        if (order && order.paymentStatus !== 'PAID') {
          order.paymentStatus = 'PAID';
          // Auto-confirm order if paid
          if (order.orderStatus === 'PLACED') {
            order.orderStatus = 'CONFIRMED';
            order.statusHistory.push({
              status: 'CONFIRMED',
              timestamp: new Date(),
              comment: 'Payment successful, order confirmed'
            });
          }
          await order.save();

          // Reduce stock
          for (const item of order.items) {
            if (item.variantId) {
                await Product.updateOne(
                  { _id: item.productId, "variants._id": item.variantId },
                  { $inc: { "variants.$.stock": -item.quantity } }
                );
            } else {
                await Product.updateOne(
                  { _id: item.productId, stock: { $gte: item.quantity } },
                  { $inc: { stock: -item.quantity } }
                );
            }
          }

          // Clear user cart
          await Cart.deleteOne({ userId: order.userId });

          // Send confirmation email
          const user = await User.findById(order.userId);
          if (user) await emailService.sendOrderConfirmation(user.email, order);
        }
      }

      res.status(200).json({ status: 'OK' });
    } catch (error) {
      next(error);
    }
  },

  // Get order by ID
  async getOrder(req, res, next) {
    try {
      const { orderId } = req.params;

      const order = await Order.findOne({ orderId })
        .populate('userId', 'name email')
        .populate({
          path: 'items.productId',
          select: 'name slug imageIds description categoryId hasVariants variants variantAttributes'
        })
        .lean();

      if (!order) {
        return errorResponse(res, 'Order not found', 404);
      }

      // Check if user owns the order or is admin/delivery/vendor
      const isOwner = order.userId._id.toString() === req.user.userId;
      const isAdminOrDelivery = ['ADMIN', 'DELIVERY'].includes(req.user.role);
      const isVendorPart = req.user.role === 'VENDOR' && order.items.some(item => 
        (item.vendorId?._id || item.vendorId)?.toString() === req.user.userId
      );

      if (!isOwner && !isAdminOrDelivery && !isVendorPart) {
        return errorResponse(res, 'Access denied', 403);
      }

      // Get payment status
      const payment = await Payment.findOne({ orderId }).lean();
      order.payment = payment;

      successResponse(res, order);
    } catch (error) {
      next(error);
    }
  },

  // Get user orders
  async getUserOrders(req, res, next) {
    try {
      const { page = 1, limit = 10 } = req.query;
      const skip = (page - 1) * limit;

      const orders = await Order.find({ userId: req.user.userId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean();

      const total = await Order.countDocuments({ userId: req.user.userId });

      successResponse(res, {
        orders,
        pagination: {
          page: Number(page),
          limit: Number(limit),
          total,
          pages: Math.ceil(total / limit)
        }
      });
    } catch (error) {
      next(error);
    }
  },

  // Update order status (Admin only)
  async updateOrderStatus(req, res, next) {
    try {
      const { orderId } = req.params;
      const { status, deliveryBoyId } = req.body;

      const orderToFind = await Order.findOne({ orderId });
      if (!orderToFind) {
        return errorResponse(res, 'Order not found', 404);
      }

      // If vendor, check if they own any items in this order
      if (req.user.role === 'VENDOR') {
        const isVendorPart = orderToFind.items.some(item => 
          (item.vendorId?._id || item.vendorId)?.toString() === req.user.userId
        );
        if (!isVendorPart) {
          return errorResponse(res, 'Access denied. You do not have products in this order.', 403);
        }
      }

      const updateData = { orderStatus: status };
      if (deliveryBoyId) {
        updateData.deliveryBoyId = deliveryBoyId;
      }
      if (req.body.estimatedDeliveryDate) {
        updateData.estimatedDeliveryDate = req.body.estimatedDeliveryDate;
      }

      const order = await Order.findOneAndUpdate(
        { orderId },
        { 
          ...updateData,
          $push: {
            statusHistory: {
              status: status,
              timestamp: new Date(),
              comment: `Order status updated to ${status}`
            }
          }
        },
        { new: true, runValidators: true }
      );

      if (!order) {
        return errorResponse(res, 'Order not found', 404);
      }

      successResponse(res, order, 'Order status updated');
    } catch (error) {
      next(error);
    }
  },

  // Cancel order (User)
  async cancelOrder(req, res, next) {
    try {
      const { orderId } = req.params;
      const { reason } = req.body;

      const order = await Order.findOne({ orderId, userId: req.user.userId });
      if (!order) {
        return errorResponse(res, 'Order not found', 404);
      }

      const cancellableStatuses = ['PLACED', 'CONFIRMED'];
      if (!cancellableStatuses.includes(order.orderStatus)) {
        return errorResponse(res, `Cannot cancel order in ${order.orderStatus} status`, 400);
      }

      order.orderStatus = 'CANCELLED';
      order.statusHistory.push({
        status: 'CANCELLED',
        timestamp: new Date(),
        comment: reason ? `Cancelled by user: ${reason}` : 'Cancelled by user'
      });

      // Restock items
      for (const item of order.items) {
        if (item.variantId) {
          await Product.updateOne(
            { _id: item.productId, "variants._id": item.variantId },
            { $inc: { "variants.$.stock": item.quantity } }
          );
        } else {
          await Product.updateOne(
            { _id: item.productId },
            { $inc: { stock: item.quantity } }
          );
        }
      }

      await order.save();

      // Send cancellation email
      const user = await User.findById(req.user.userId);
      if (user) await emailService.sendOrderUpdate(user.email, order, 'CANCELLED');

      successResponse(res, order, 'Order cancelled successfully');
    } catch (error) {
      next(error);
    }
  },

  // Request Return/Replacement (User)
  async requestReturn(req, res, next) {
    try {
      const { orderId } = req.params;
      const { type, reason } = req.body; // type: 'RETURN' or 'REPLACEMENT'

      if (!['RETURN', 'REPLACEMENT'].includes(type)) {
        return errorResponse(res, 'Invalid return type', 400);
      }

      const order = await Order.findOne({ orderId, userId: req.user.userId });
      if (!order) {
        return errorResponse(res, 'Order not found', 404);
      }

      if (order.orderStatus !== 'DELIVERED') {
        return errorResponse(res, 'Only delivered orders can be returned', 400);
      }

      // Check return window (7 days)
      const deliveryDate = order.deliveredAt || order.updatedAt; // Fallback to updatedAt if deliveredAt not explicitly set
      const diffTime = Math.abs(new Date() - new Date(deliveryDate));
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      if (diffDays > 7) {
        return errorResponse(res, 'Return window (7 days) has expired', 400);
      }

      const newStatus = type === 'RETURN' ? 'RETURN_REQUESTED' : 'REPLACEMENT_REQUESTED';
      order.orderStatus = newStatus;
      order.returnReason = reason;
      order.statusHistory.push({
        status: newStatus,
        timestamp: new Date(),
        comment: `Return/Replacement requested: ${reason}`
      });

      await order.save();
      successResponse(res, order, `${type} request submitted successfully`);
    } catch (error) {
      next(error);
    }
  },

  // Download Invoice (Public/User/Admin)
  async downloadInvoice(req, res, next) {
    try {
      const { orderId } = req.params;

      const order = await Order.findOne({ orderId });
      if (!order) {
        return errorResponse(res, 'Order not found', 404);
      }

      // Authorization check (owner, admin, or vendor part of order)
      const isOwner = order.userId.toString() === req.user.userId;
      const isAdmin = req.user.role === 'ADMIN';
      const isVendorPart = req.user.role === 'VENDOR' && order.items.some(item => 
        (item.vendorId?._id || item.vendorId)?.toString() === req.user.userId
      );

      if (!isOwner && !isAdmin && !isVendorPart) {
        return errorResponse(res, 'Access denied', 403);
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename=invoice_${orderId}.pdf`);

      generateInvoice(order, res);
    } catch (error) {
      next(error);
    }
  }
};

module.exports = orderController;