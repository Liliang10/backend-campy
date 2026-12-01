const midtransClient = require('midtrans-client');
const crypto = require('crypto');
const { supabase } = require('../config/supabase');

// Midtrans Snap client (untuk mendapatkan Snap Token)
const snap = new midtransClient.Snap({
  isProduction: false,
  serverKey: process.env.MIDTRANS_SERVER_KEY,
  clientKey: process.env.MIDTRANS_CLIENT_KEY,
});

// Midtrans Core API client (untuk verifikasi notifikasi)
const coreApi = new midtransClient.CoreApi({
  isProduction: false,
  serverKey: process.env.MIDTRANS_SERVER_KEY,
  clientKey: process.env.MIDTRANS_CLIENT_KEY,
});

/**
 * Helper: validasi order, cek kepemilikan, dan siapkan parameter Midtrans
 */
async function prepareOrderForMidtrans(req, ordId) {
  const client = req.supabase || supabase;

  const { data: order, error: orderErr } = await client
    .from('orders')
    .select('*')
    .eq('id', ordId)
    .maybeSingle();

  if (orderErr || !order) {
    return {
      errorStatus: 404,
      errorMessage: `Pesanan dengan ID "${ordId}" tidak ditemukan.`,
    };
  }

  const isStaff = ['admin', 'petugas', 'super_admin', 'superadmin'].includes(req.userRole);
  if (!isStaff && order.user_id !== req.user.id) {
    return {
      errorStatus: 403,
      errorMessage: 'Akses ditolak: pesanan ini bukan milik Anda.',
    };
  }

  const { data: profile } = await client
    .from('profiles')
    .select('full_name, phone, email, address')
    .eq('id', order.user_id)
    .maybeSingle();

  const midtransOrderId = `CAMPY-${ordId.replace(/[^a-zA-Z0-9]/g, '')}-${Date.now()}`;
  const grossAmount = Math.round(Number(order.total || order.subtotal || 0));
  const customerEmail = profile?.email || req.user?.email || '';
  const customerPhone = profile?.phone || '';
  const itemName = `Sewa Alat Camping - ${order.product_name || ordId}`.slice(0, 50);

  const customerDetails = {
    first_name: (profile?.full_name || 'Pelanggan').slice(0, 50),
    ...(customerEmail ? { email: customerEmail } : {}),
    ...(customerPhone ? { phone: customerPhone } : {}),
    ...(profile?.address ? { billing_address: { address: profile.address } } : {}),
  };

  return {
    client,
    order,
    midtransOrderId,
    grossAmount,
    customerDetails,
    itemDetails: [
      {
        id: String(ordId).slice(0, 50),
        price: grossAmount,
        quantity: 1,
        name: itemName,
      },
    ],
  };
}

/**
 * Buat Midtrans Snap Token untuk pembayaran
 * POST /api/payment/create-token
 * Body: { orderId }
 */
async function createSnapToken(req, res) {
  try {
    const { orderId, order_id } = req.body;
    const ordId = orderId || order_id;

    if (!ordId) {
      return res.status(400).json({
        success: false,
        message: 'orderId wajib disertakan.',
      });
    }

    const prep = await prepareOrderForMidtrans(req, ordId);
    if (prep.errorStatus) {
      return res.status(prep.errorStatus).json({
        success: false,
        message: prep.errorMessage,
      });
    }

    const { client, midtransOrderId, grossAmount, customerDetails, itemDetails } = prep;

    const parameter = {
      transaction_details: {
        order_id: midtransOrderId,
        gross_amount: grossAmount,
      },
      customer_details: customerDetails,
      item_details: itemDetails,
      callbacks: {
        finish: `${process.env.APP_BASE_URL || 'https://backend-campy-production.up.railway.app'}/payment/finish`,
        error: `${process.env.APP_BASE_URL || 'https://backend-campy-production.up.railway.app'}/payment/error`,
        pending: `${process.env.APP_BASE_URL || 'https://backend-campy-production.up.railway.app'}/payment/pending`,
      },
      expiry: {
        unit: 'minutes',
        duration: 60,
      },
    };

    const snapResponse = await snap.createTransaction(parameter);

    try {
      await client
        .from('orders')
        .update({ midtrans_order_id: midtransOrderId })
        .eq('id', ordId);
    } catch (_) {}

    return res.status(200).json({
      success: true,
      message: 'Snap token berhasil dibuat.',
      data: {
        snapToken: snapResponse.token,
        snapUrl: snapResponse.redirect_url,
        midtransOrderId,
        orderId: ordId,
        grossAmount,
      },
    });
  } catch (err) {
    console.error('createSnapToken error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal membuat token pembayaran Midtrans.',
      error: err.message,
    });
  }
}

/**
 * Buat transaksi QRIS langsung via Midtrans Core API (tanpa browser/Snap)
 * POST /api/payment/charge-qris
 * Body: { orderId }
 */
async function chargeQris(req, res) {
  try {
    const { orderId, order_id } = req.body;
    const ordId = orderId || order_id;

    if (!ordId) {
      return res.status(400).json({
        success: false,
        message: 'orderId wajib disertakan.',
      });
    }

    const prep = await prepareOrderForMidtrans(req, ordId);
    if (prep.errorStatus) {
      return res.status(prep.errorStatus).json({
        success: false,
        message: prep.errorMessage,
      });
    }

    const { client, midtransOrderId, grossAmount, customerDetails, itemDetails } = prep;

    const chargeParameter = {
      payment_type: 'qris',
      transaction_details: {
        order_id: midtransOrderId,
        gross_amount: grossAmount,
      },
      customer_details: customerDetails,
      item_details: itemDetails,
      qris: {
        acquirer: 'gopay',
      },
    };

    const chargeResponse = await coreApi.charge(chargeParameter);
    const qrAction = (chargeResponse.actions || []).find(
      (a) => a.name === 'generate-qr-code',
    );

    try {
      await client
        .from('orders')
        .update({ midtrans_order_id: midtransOrderId })
        .eq('id', ordId);
    } catch (_) {}

    return res.status(200).json({
      success: true,
      message: 'QRIS berhasil dibuat.',
      data: {
        orderId: ordId,
        midtransOrderId,
        transactionId: chargeResponse.transaction_id,
        transactionStatus: chargeResponse.transaction_status,
        grossAmount,
        qrString: chargeResponse.qr_string,
        qrImageUrl: qrAction?.url || null,
        expiryTime: chargeResponse.expiry_time || null,
        acquirer: chargeResponse.acquirer || 'gopay',
      },
    });
  } catch (err) {
    console.error('chargeQris error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal membuat QRIS Midtrans.',
      error: err.message,
    });
  }
}

/**
 * Webhook / Notification handler dari Midtrans
 * POST /api/payment/notification
 */
async function handleNotification(req, res) {
  try {
    const notification = req.body;
    console.log('[Midtrans Notification]', JSON.stringify(notification));

    // Verifikasi notifikasi menggunakan Midtrans SDK
    const statusResponse = await coreApi.transaction.notification(notification);

    const {
      order_id: midtransOrderId,
      transaction_status,
      fraud_status,
      payment_type,
      gross_amount,
      transaction_id,
    } = statusResponse;

    console.log(`[Midtrans] order_id=${midtransOrderId}, transaction_status=${transaction_status}, fraud_status=${fraud_status}`);

    // Tentukan status pembayaran
    let paymentStatus = 'pending';
    let orderStatus = null;

    if (transaction_status === 'capture') {
      paymentStatus = fraud_status === 'challenge' ? 'challenge' : 'success';
      orderStatus = fraud_status === 'challenge' ? null : 'active';
    } else if (transaction_status === 'settlement') {
      paymentStatus = 'success';
      orderStatus = 'active';
    } else if (['cancel', 'deny', 'expire'].includes(transaction_status)) {
      paymentStatus = 'failed';
      orderStatus = 'cancelled';
    } else if (transaction_status === 'pending') {
      paymentStatus = 'pending';
    }

    const client = supabase;

    // Cari order internal berdasarkan midtrans_order_id
    const { data: order } = await client
      .from('orders')
      .select('id, user_id, total')
      .eq('midtrans_order_id', midtransOrderId)
      .maybeSingle();

    if (!order) {
      console.warn(`[Midtrans] Order tidak ditemukan untuk midtrans_order_id: ${midtransOrderId}`);
      return res.status(200).json({ success: true, message: 'Order tidak ditemukan, abaikan.' });
    }

    // Catat/update transaksi di database
    const trxId = `TRX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const now = new Date();
    const jakartaNow = new Date(now.getTime() + 7 * 60 * 60 * 1000);
    const dateStr = `${String(jakartaNow.getUTCDate()).padStart(2, '0')}/${String(jakartaNow.getUTCMonth() + 1).padStart(2, '0')}/${jakartaNow.getUTCFullYear()}`;
    const timeStr = `${String(jakartaNow.getUTCHours()).padStart(2, '0')}:${String(jakartaNow.getUTCMinutes()).padStart(2, '0')} WIB`;

    // Cek apakah transaksi sudah ada (untuk hindari duplikat)
    const { data: existingTrx } = await client
      .from('transactions')
      .select('id, status')
      .eq('midtrans_transaction_id', transaction_id)
      .maybeSingle();

    if (existingTrx) {
      // Update status yang ada jika berubah
      if (existingTrx.status !== paymentStatus) {
        await client
          .from('transactions')
          .update({ status: paymentStatus })
          .eq('id', existingTrx.id);
      }
    } else {
      // Insert transaksi baru
      await client.from('transactions').insert({
        id: trxId,
        user_id: order.user_id,
        order_id: order.id,
        amount: parseInt(gross_amount) || order.total,
        date: dateStr,
        time: timeStr,
        status: paymentStatus,
        payment_method: payment_type || 'midtrans',
        recipient: 'Campy Outdoor Equipment',
        midtrans_transaction_id: transaction_id,
        midtrans_order_id: midtransOrderId,
      });
    }

    // Update status order jika perlu
    if (orderStatus) {
      await client
        .from('orders')
        .update({ status: orderStatus })
        .eq('id', order.id);
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('handleNotification error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal memproses notifikasi pembayaran.',
      error: err.message,
    });
  }
}

/**
 * Cek status pembayaran Midtrans
 * GET /api/payment/status/:midtransOrderId
 */
async function checkPaymentStatus(req, res) {
  try {
    const { midtransOrderId } = req.params;

    if (!midtransOrderId) {
      return res.status(400).json({
        success: false,
        message: 'midtransOrderId wajib disertakan.',
      });
    }

    const statusResponse = await coreApi.transaction.status(midtransOrderId);
    const txStatus = String(statusResponse.transaction_status || '').toLowerCase();
    const fraudStatus = String(statusResponse.fraud_status || '').toLowerCase();

    // Sync status ke orders jika sudah settlement/capture atau gagal (berguna saat webhook tidak bisa tembus localhost)
    const client = req.supabase || supabase;
    if (txStatus === 'settlement' || (txStatus === 'capture' && fraudStatus !== 'challenge')) {
      try {
        await client
          .from('orders')
          .update({ status: 'active' })
          .eq('midtrans_order_id', midtransOrderId);
      } catch (_) {}
    } else if (['cancel', 'deny', 'expire'].includes(txStatus)) {
      try {
        await client
          .from('orders')
          .update({ status: 'cancelled' })
          .eq('midtrans_order_id', midtransOrderId);
      } catch (_) {}
    }

    return res.status(200).json({
      success: true,
      data: {
        orderId: midtransOrderId,
        transactionStatus: statusResponse.transaction_status,
        fraudStatus: statusResponse.fraud_status,
        paymentType: statusResponse.payment_type,
        grossAmount: statusResponse.gross_amount,
        transactionId: statusResponse.transaction_id,
        transactionTime: statusResponse.transaction_time,
      },
    });
  } catch (err) {
    console.error('checkPaymentStatus error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal memeriksa status pembayaran.',
      error: err.message,
    });
  }
}

module.exports = {
  createSnapToken,
  chargeQris,
  handleNotification,
  checkPaymentStatus,
};
