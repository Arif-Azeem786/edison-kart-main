const Product = require('./product.model');
const Category = require('../category/category.model');
const { successResponse, errorResponse } = require('../../utils/responseFormatter');
const slugify = require('../../utils/slugify');
const { getImageStream, getImageInfo, deleteImage, getImagesInfo } = require('../../config/gridfs');
const mongoose = require('mongoose');

const productController = {
  // Create product (Admin only)
  async create(req, res, next) {
    try {
      const { name, description, brand, categoryId, price, discountPrice, stock, isFlashSale, flashSaleEndTime, hasVariants, variantAttributes, variants } = req.body;

      // Handle FormData string conversions and nulls
      const cleanIsFlashSale = isFlashSale === 'true' || isFlashSale === true;
      const cleanFlashSaleEndTime = (flashSaleEndTime && flashSaleEndTime !== 'undefined' && flashSaleEndTime !== 'null' && flashSaleEndTime !== '') ? new Date(flashSaleEndTime) : null;
      const cleanHasVariants = hasVariants === 'true' || hasVariants === true;

      let cleanVariantAttributes = [];
      let cleanVariants = [];

      if (cleanHasVariants) {
        try {
          cleanVariantAttributes = typeof variantAttributes === 'string' ? JSON.parse(variantAttributes) : variantAttributes;
          cleanVariants = typeof variants === 'string' ? JSON.parse(variants) : variants;
        } catch (e) {
          return errorResponse(res, 'Invalid variants data format', 400);
        }
      }

      // Check category exists
      if (!categoryId || !mongoose.Types.ObjectId.isValid(categoryId)) {
        return errorResponse(res, 'Invalid or missing Category ID', 400);
      }

      const category = await Category.findById(categoryId);
      if (!category) {
        return errorResponse(res, 'Category not found', 400);
      }

      const slug = slugify(name);

      // Check if slug exists
      const existingProduct = await Product.findOne({ slug });
      if (existingProduct) {
        return errorResponse(res, 'Product with this name already exists', 400);
      }

      // Handle uploaded images
      console.log('[Product Create] Files received:', req.files?.length || 0, 'files');
      const imageIds = req.files?.map(file => file.id) || [];

      const product = await Product.create({
        name,
        slug,
        description,
        categoryId,
        imageIds,
        brand,
        price,
        discountPrice,
        stock,
        isFlashSale: cleanIsFlashSale,
        flashSaleEndTime: cleanFlashSaleEndTime,
        vendorId: req.user.role === 'VENDOR' ? req.user.userId : req.body.vendorId,
        hasVariants: cleanHasVariants,
        variantAttributes: cleanVariantAttributes,
        variants: cleanVariants
      });

      successResponse(res, product, 'Product created successfully', 201);
    } catch (error) {
      next(error);
    }
  },

  // Get all products (Admin - with full filtering)
  async getAdminProducts(req, res, next) {
    try {
      const {
        page = 1,
        limit = 12,
        category,
        minPrice,
        maxPrice,
        sort = 'createdAt',
        order = 'desc',
        search,
        isActive
      } = req.query;

      const query = {};

      // Status filter
      if (isActive !== undefined && isActive !== 'all') {
        query.isActive = isActive === 'true';
      }

      // Vendor filter - if user is a VENDOR, they can only see their own products
      if (req.user.role === 'VENDOR') {
        query.vendorId = req.user.userId;
      } else if (req.user.role === 'ADMIN' && req.query.vendorId) {
        query.vendorId = req.query.vendorId;
      }

      // Category filter
      if (category && category !== 'all') {
        // If category is ObjectId
        if (mongoose.Types.ObjectId.isValid(category)) {
          query.categoryId = category;
        } else {
          const categoryDoc = await Category.findOne({ slug: category });
          if (categoryDoc) query.categoryId = categoryDoc._id;
        }
      }

      // Search (Regex for partial match)
      if (search) {
        query.$or = [
          { name: { $regex: search, $options: 'i' } },
          { description: { $regex: search, $options: 'i' } }
        ];
      }

      // Pagination
      const skip = (page - 1) * limit;
      const sortOptions = { [sort]: order === 'desc' ? -1 : 1 };

      const products = await Product.find(query)
        .populate('categoryId', 'name slug')
        .sort(sortOptions)
        .skip(skip)
        .limit(Number(limit))
        .lean();

      // Get images
      for (let product of products) {
        if (product.imageIds?.length > 0) {
          product.images = await getImagesInfo(product.imageIds);
        }
      }

      const total = await Product.countDocuments(query);

      successResponse(res, {
        products,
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

  // Get all products (Public - Active only)
  async getAll(req, res, next) {
    try {
      const {
        page = 1,
        limit = 12,
        category,
        minPrice,
        maxPrice,
        sort = 'createdAt',
        order = 'desc',
        search,
        rating,
        availability,
        discount,
        brand,
        isFlashSale
      } = req.query;

      const query = { isActive: true };

      // Flash sale filter — only active sales whose end time hasn't passed
      if (isFlashSale === 'true') {
        query.isFlashSale = true;
        query.flashSaleEndTime = { $gt: new Date() };
      }

      // Category filter
      if (category) {
        const categoryDoc = await Category.findOne({ slug: category });
        if (categoryDoc) {
          query.categoryId = categoryDoc._id;
        }
      }

      // Price filter
      if (minPrice || maxPrice) {
        query.price = {};
        if (minPrice) query.price.$gte = Number(minPrice);
        if (maxPrice) query.price.$lte = Number(maxPrice);
      }

      // Rating filter
      if (rating) {
        query.averageRating = { $gte: Number(rating) };
      }

      // Availability filter
      if (availability === 'inStock') {
        query.stock = { $gt: 0 };
      }

      // Brand filter
      if (brand) {
        const brands = brand.split(',');
        query.brand = { $in: brands };
      }

      // Discount filter
      if (discount) {
        const minDiscount = Number(discount);
        query.$expr = {
          $gte: [
            {
              $multiply: [
                {
                  $divide: [
                    { $subtract: ["$price", { $ifNull: ["$discountPrice", "$price"] }] },
                    "$price"
                  ]
                },
                100
              ]
            },
            minDiscount
          ]
        };
      }

      // Search
      if (search) {
        query.$text = { $search: search };
      }

      // Pagination
      const skip = (page - 1) * limit;
      const sortOptions = { [sort]: order === 'desc' ? -1 : 1 };

      const products = await Product.find(query)
        .populate('categoryId', 'name slug')
        .sort(sortOptions)
        .skip(skip)
        .limit(Number(limit))
        .lean();

      // Get images
      for (let product of products) {
        if (product.imageIds?.length > 0) {
          product.images = await getImagesInfo(product.imageIds);
        }
      }

      const total = await Product.countDocuments(query);

      successResponse(res, {
        products,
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

  // Get search suggestions
  async getSuggestions(req, res, next) {
    try {
      const { q } = req.query;
      if (!q || q.length < 1) {
        return successResponse(res, []);
      }

      const suggestions = await Product.find({
        isActive: true,
        $or: [
          { name: { $regex: q, $options: 'i' } },
          { brand: { $regex: q, $options: 'i' } }
        ]
      })
        .select('name brand imageIds')
        .limit(8)
        .lean();

      // Get first image for each suggestion
      for (let product of suggestions) {
        if (product.imageIds?.length > 0) {
          product.image = await getImageInfo(product.imageIds[0]);
        }
      }

      successResponse(res, suggestions);
    } catch (error) {
      next(error);
    }
  },


  // Get product by slug or id
  async getBySlug(req, res, next) {
    try {
      const param = req.params.slug;
      const isObjectId = mongoose.Types.ObjectId.isValid(param);

      const query = isObjectId
        ? { _id: param }
        : { slug: param, isActive: true };

      const product = await Product.findOne(query)
        .populate('categoryId', 'name slug')
        .lean();

      if (!product) {
        return errorResponse(res, 'Product not found', 404);
      }

      // Get images
      if (product.imageIds && product.imageIds.length > 0) {
        product.images = await getImagesInfo(product.imageIds);
      }

      // Get related products (same category)
      const relatedProducts = await Product.find({
        categoryId: product.categoryId,
        _id: { $ne: product._id },
        isActive: true
      })
        .limit(4)
        .select('name slug price discountPrice imageIds')
        .lean();

      product.relatedProducts = relatedProducts;

      successResponse(res, product);
    } catch (error) {
      next(error);
    }
  },

  // Update product (Admin only)
  async update(req, res, next) {
    try {
      const { id } = req.params;
      
      // Ownership check for vendors
      if (req.user.role === 'VENDOR') {
        const existing = await Product.findById(id);
        if (!existing || existing.vendorId?.toString() !== req.user.userId) {
          return errorResponse(res, 'Access denied. You can only update your own products.', 403);
        }
      }

      const { name, description, brand, categoryId, price, discountPrice, stock, isActive, isFlashSale, flashSaleEndTime, hasVariants, variantAttributes, variants } = req.body;

      // Handle FormData string conversions and nulls
      const cleanIsFlashSale = isFlashSale === 'true' || isFlashSale === true;
      const cleanFlashSaleEndTime = (flashSaleEndTime && flashSaleEndTime !== 'undefined' && flashSaleEndTime !== 'null' && flashSaleEndTime !== '') ? new Date(flashSaleEndTime) : null;
      const cleanIsActive = isActive === 'true' || isActive === true || isActive === undefined; // Default active if undefined
      const cleanHasVariants = hasVariants === 'true' || hasVariants === true;

      const updateData = {
        description,
        brand,
        price,
        discountPrice,
        stock,
        isActive: cleanIsActive,
        isFlashSale: cleanIsFlashSale,
        flashSaleEndTime: cleanFlashSaleEndTime,
        hasVariants: cleanHasVariants
      };

      if (cleanHasVariants) {
        try {
          updateData.variantAttributes = typeof variantAttributes === 'string' ? JSON.parse(variantAttributes) : variantAttributes;
          updateData.variants = typeof variants === 'string' ? JSON.parse(variants) : variants;
        } catch (e) {
          return errorResponse(res, 'Invalid variants data format', 400);
        }
      }

      if (name) {
        updateData.name = name;
        updateData.slug = slugify(name);
      }

      // Handle new images if uploaded
      if (req.files && req.files.length > 0) {
        const product = await Product.findById(id);
        if (product && product.imageIds.length > 0) {
          // Delete old images
          for (const imageId of product.imageIds) {
            try {
              await deleteImage(imageId);
            } catch (err) {
              console.error('Failed to delete image:', err);
            }
          }
        }
        updateData.imageIds = req.files.map(file => file.id);
      }

      const product = await Product.findByIdAndUpdate(
        id,
        updateData,
        { new: true, runValidators: true }
      ).populate('categoryId', 'name slug');

      if (!product) {
        return errorResponse(res, 'Product not found', 404);
      }

      successResponse(res, product, 'Product updated successfully');
    } catch (error) {
      next(error);
    }
  },

  // Delete product (Admin only)
  async delete(req, res, next) {
    try {
      const { id } = req.params;

      const product = await Product.findById(id);
      if (!product) {
        return errorResponse(res, 'Product not found', 404);
      }

      // Ownership check for vendors
      if (req.user.role === 'VENDOR' && product.vendorId?.toString() !== req.user.userId) {
        return errorResponse(res, 'Access denied. You can only delete your own products.', 403);
      }

      // Soft delete — keep images intact so the product can be reactivated later
      product.isActive = false;
      await product.save();

      successResponse(res, null, 'Product deleted successfully');
    } catch (error) {
      next(error);
    }
  },

  // Get product image
  async getImage(req, res, next) {
    try {
      const { imageId } = req.params;

      if (!mongoose.Types.ObjectId.isValid(imageId)) {
        return errorResponse(res, 'Invalid image ID', 400);
      }

      const imageInfo = await getImageInfo(new mongoose.Types.ObjectId(imageId));
      if (!imageInfo) {
        return errorResponse(res, 'Image not found', 404);
      }

      res.set('Content-Type', imageInfo.contentType);
      res.set('Content-Length', imageInfo.length);

      const stream = getImageStream(new mongoose.Types.ObjectId(imageId));
      stream.pipe(res);
    } catch (error) {
      next(error);
    }
  }
};

module.exports = productController;