const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middlewares/auth');
const {
  createSnapToken,
  chargeQris,
  handleNotification,
  checkPaymentStatus,
} = require('../controllers/paymentController');

// POST /api/payment/create-token - Buat Snap token (perlu login)
router.post('/create-token', requireAuth, createSnapToken);

// POST /api/payment/charge-qris - Buat QRIS langsung di app (perlu login)
router.post('/charge-qris', requireAuth, chargeQris);

// POST /api/payment/notification - Webhook dari Midtrans (tidak perlu auth)
router.post('/notification', handleNotification);

// GET /api/payment/status/:midtransOrderId - Cek status (perlu login)
router.get('/status/:midtransOrderId', requireAuth, checkPaymentStatus);

module.exports = router;
