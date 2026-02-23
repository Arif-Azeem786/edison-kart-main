const axios = require('axios');
const crypto = require('crypto');

class CashfreeService {
  constructor() {
    this.apiUrl = process.env.CASHFREE_API_URL;
    this.appId = process.env.CASHFREE_APP_ID;
    this.secretKey = process.env.CASHFREE_SECRET_KEY;
    this.returnUrl = process.env.CASHFREE_RETURN_URL;
    this.webhookSecret = process.env.CASHFREE_WEBHOOK_SECRET;

    this.client = axios.create({
      baseURL: this.apiUrl,
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': '2023-08-01',
        'x-client-id': this.appId,
        'x-client-secret': this.secretKey
      }
    });
  }

  async createOrder(orderData) {
    try {
      const {
        orderId,
        amount,
        customerName,
        customerEmail,
        customerPhone
      } = orderData;

      const payload = {
        order_id: orderId,
        order_amount: amount,
        order_currency: 'INR',
        order_note: 'Order from Edisonkart',
        customer_details: {
          customer_id: `cust_${Date.now()}`,
          customer_name: customerName,
          customer_email: customerEmail,
          customer_phone: customerPhone
        },
        order_meta: {
          return_url: this.returnUrl
        }
      };

      const response = await this.client.post('/orders', payload);
      return response.data;
    } catch (error) {
      console.error('Cashfree order creation failed:', error.response?.data || error.message);
      const errorMessage = error.response?.data?.message || error.message || 'Payment gateway error';
      throw new Error(errorMessage);
    }
  }

  async getOrderStatus(orderId) {
    try {
      const response = await this.client.get(`/orders/${orderId}`);
      return response.data;
    } catch (error) {
      console.error('Cashfree order status check failed:', error.response?.data || error.message);
      throw new Error('Failed to fetch payment status');
    }
  }

  verifyWebhookSignature(signature, body) {
    try {
      const expectedSignature = crypto
        .createHmac('sha256', this.webhookSecret)
        .update(JSON.stringify(body))
        .digest('hex');
      
      return signature === expectedSignature;
    } catch (error) {
      console.error('Webhook signature verification failed:', error);
      return false;
    }
  }
}

module.exports = new CashfreeService();