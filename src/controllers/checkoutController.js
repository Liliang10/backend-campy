const { supabase } = require('../config/supabase');
const { calculateDistanceFromStore } = require('./locationController');

/**
 * Calculate checkout totals derived strictly from product prices in database
 * POST /api/checkout/calculate
 * Body: { deliveryMethod: 'pickup' | 'delivery', rentalDurationDays, deliveryLat, deliveryLng, items: [{ productId, qty }] }
 */
async function calculateCheckout(req, res) {
  try {
    const {
      deliveryMethod = 'pickup',
      delivery_method,
      rentalDurationDays,
      rental_duration_days,
      deliveryLat,
      delivery_lat,
      deliveryLng,
      delivery_lng,
      items = [],
    } = req.body;
    const client = req.supabase || supabase;

    const dMethod = String(deliveryMethod || delivery_method || 'pickup').toLowerCase();
    const durationDays = Number.parseInt(
      rentalDurationDays ?? rental_duration_days ?? 1,
      10,
    );
    if (!['pickup', 'delivery'].includes(dMethod)) {
      return res.status(400).json({
        success: false,
        message: 'Metode pengiriman harus pickup atau delivery.',
      });
    }
    if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 365) {
      return res.status(400).json({
        success: false,
        message: 'Durasi sewa harus antara 1 sampai 365 hari.',
      });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Pesanan harus memiliki minimal 1 item.',
      });
    }

    const isDelivery = dMethod === 'delivery';
    let deliveryFee = isDelivery ? 10000 : 0;
    let deliveryDistanceKm = null;
    let deliveryDurationText = null;

    if (isDelivery) {
      const lat = deliveryLat ?? delivery_lat;
      const lng = deliveryLng ?? delivery_lng;
      if (lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
        const distInfo = await calculateDistanceFromStore(lat, lng, client);
        deliveryFee = distInfo.deliveryFee;
        deliveryDistanceKm = distInfo.distanceKm;
        deliveryDurationText = distInfo.durationText;
      }
    }

    let subtotal = 0;
    let itemsCount = 0;
    const verifiedItems = [];

    for (const item of items) {
      const productId = item.productId || item.product_id;
      const qty = Number.parseInt(item.qty, 10);
      if (!productId || !Number.isInteger(qty) || qty <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Setiap item harus memiliki productId dan qty lebih dari 0.',
        });
      }

      const { data: product, error } = await client
        .from('products')
        .select('id, name, price, stock')
        .eq('id', productId)
        .maybeSingle();

      if (error) {
        return res.status(400).json({
          success: false,
          message: 'Gagal memverifikasi harga produk.',
          error: error.message,
        });
      }
      if (!product) {
        return res.status(400).json({
          success: false,
          message: `Produk dengan ID "${productId}" tidak ditemukan.`,
        });
      }

      const itemSubtotal = product.price * qty * durationDays;
      subtotal += itemSubtotal;
      itemsCount += qty;
      verifiedItems.push({
        productId: product.id,
        name: product.name,
        price: product.price,
        qty,
        rentalDurationDays: durationDays,
        subtotal: itemSubtotal,
        availableStock: product.stock,
      });
    }

    const total = subtotal + deliveryFee;

    return res.status(200).json({
      success: true,
      data: {
        deliveryMethod: isDelivery ? 'delivery' : 'pickup',
        rentalDurationDays: durationDays,
        deliveryFee,
        deliveryDistanceKm,
        deliveryDurationText,
        subtotal,
        total,
        itemsCount,
        items: verifiedItems,
        formatted: {
          subtotal: `Rp ${subtotal.toLocaleString('id-ID')}`,
          deliveryFee: `Rp ${deliveryFee.toLocaleString('id-ID')}`,
          total: `Rp ${total.toLocaleString('id-ID')}`,
        },
      },
    });
  } catch (err) {
    console.error('Calculate checkout error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal menghitung kalkulasi checkout.',
      error: err.message,
    });
  }
}

module.exports = {
  calculateCheckout,
};
