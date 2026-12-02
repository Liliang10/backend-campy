const https = require('https');
const { supabase } = require('../config/supabase');

const STORE_NAME = process.env.STORE_NAME || 'Campy Outdoor Store';
const STORE_ADDRESS = process.env.STORE_ADDRESS || 'Jl. Campy No. 1, Jakarta';
const STORE_LAT = Number.parseFloat(process.env.STORE_LAT || '-6.2088');
const STORE_LNG = Number.parseFloat(process.env.STORE_LNG || '106.8456');
const RATE_PER_10KM = Number.parseInt(process.env.DELIVERY_RATE_PER_10KM || '10000', 10);

async function getActiveStoreConfig(client) {
  const db = client || supabase;
  try {
    const { data, error } = await db
      .from('store_settings')
      .select('store_name, store_address, latitude, longitude, rate_per_10km')
      .eq('id', 'default')
      .maybeSingle();

    if (!error && data) {
      return {
        name: data.store_name || STORE_NAME,
        address: data.store_address || STORE_ADDRESS,
        latitude: Number(data.latitude ?? STORE_LAT),
        longitude: Number(data.longitude ?? STORE_LNG),
        ratePer10Km: Number(data.rate_per_10km ?? RATE_PER_10KM),
      };
    }
  } catch (_) {}

  return {
    name: STORE_NAME,
    address: STORE_ADDRESS,
    latitude: STORE_LAT,
    longitude: STORE_LNG,
    ratePer10Km: RATE_PER_10KM,
  };
}

function getMapsKey() {
  return (process.env.GOOGLE_MAPS_API_KEY || '').trim();
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(
        url,
        {
          headers: {
            'User-Agent': 'CampyOutdoorApp/1.0 (contact@campy.app)',
            Accept: 'application/json',
          },
        },
        (resp) => {
          let body = '';
          resp.on('data', (chunk) => {
            body += chunk;
          });
          resp.on('end', () => {
            try {
              resolve(JSON.parse(body));
            } catch (e) {
              reject(new Error(`Invalid JSON from Maps API: ${e.message}`));
            }
          });
        },
      )
      .on('error', reject);
  });
}

function formatDurationMinutes(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} menit`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} jam ${rem} menit` : `${hrs} jam`;
}

/**
 * Fallback rumus Haversine jika Google Distance Matrix & OSRM tidak tersedia
 */
function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

/**
 * Hitung ongkos kirim: Rp 10.000 per 10 km (dibulatkan ke atas per blok 10 km)
 */
function computeDeliveryFeeFromKm(distanceKm) {
  const km = Number(distanceKm) || 0;
  if (km <= 0) return RATE_PER_10KM;
  const blocks = Math.max(1, Math.ceil(km / 10));
  return blocks * RATE_PER_10KM;
}

/**
 * Hitung jarak & ongkos kirim dari toko Campy ke titik pelanggan.
 * Prioritas: Google Distance Matrix API -> OSRM Driving Route (gratis) -> Haversine.
 */
async function calculateDistanceFromStore(destLat, destLng, client) {
  const lat = Number(destLat);
  const lng = Number(destLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new Error('Koordinat tujuan (latitude/longitude) tidak valid.');
  }

  const store = await getActiveStoreConfig(client);
  const apiKey = getMapsKey();
  if (apiKey) {
    try {
      const url = `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${store.latitude},${store.longitude}&destinations=${lat},${lng}&mode=driving&language=id&key=${encodeURIComponent(apiKey)}`;
      const json = await fetchJson(url);
      const element = json?.rows?.[0]?.elements?.[0];
      if (json.status === 'OK' && element?.status === 'OK' && element.distance?.value != null) {
        const distanceKm = Number((element.distance.value / 1000).toFixed(2));
        const durationText = element.duration?.text || null;
        return {
          distanceKm,
          durationText,
          deliveryFee: computeDeliveryFeeFromKm(distanceKm),
          source: 'google_distance_matrix',
        };
      }
    } catch (e) {
      console.warn('Google Distance Matrix fallback:', e.message);
    }
  }

  // Gratis tanpa API Key: OSRM Driving Route
  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${store.longitude},${store.latitude};${lng},${lat}?overview=false`;
    const osrmJson = await fetchJson(osrmUrl);
    const route = osrmJson?.routes?.[0];
    if (osrmJson?.code === 'Ok' && route?.distance != null) {
      const distanceKm = Number((route.distance / 1000).toFixed(2));
      const durationText = formatDurationMinutes(route.duration);
      return {
        distanceKm,
        durationText,
        deliveryFee: computeDeliveryFeeFromKm(distanceKm),
        source: 'osrm_driving',
      };
    }
  } catch (e) {
    console.warn('OSRM fallback to Haversine:', e.message);
  }

  const distanceKm = haversineDistanceKm(store.latitude, store.longitude, lat, lng);
  return {
    distanceKm,
    durationText: null,
    deliveryFee: computeDeliveryFeeFromKm(distanceKm),
    source: 'haversine_fallback',
  };
}

/**
 * GET /api/location/store
 */
async function getStoreInfo(req, res) {
  const store = await getActiveStoreConfig(req.supabase);
  return res.status(200).json({
    success: true,
    data: {
      name: store.name,
      address: store.address,
      latitude: store.latitude,
      longitude: store.longitude,
      ratePer10Km: store.ratePer10Km,
      hasGoogleMapsKey: Boolean(getMapsKey()),
    },
  });
}

/**
 * PUT /api/location/store (Admin / Super Admin)
 * Body: { address, latitude, longitude, name? }
 */
async function updateStoreLocation(req, res) {
  try {
    const { address, storeAddress, name, storeName } = req.body;
    const lat = Number(req.body.latitude ?? req.body.lat);
    const lng = Number(req.body.longitude ?? req.body.lng);
    const resolvedAddress = String(address || storeAddress || '').trim();
    const resolvedName = String(name || storeName || STORE_NAME).trim();

    if (!resolvedAddress || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({
        success: false,
        message: 'Alamat, latitude, dan longitude toko wajib diisi.',
      });
    }

    const client = req.supabase || supabase;
    const { data, error } = await client
      .from('store_settings')
      .upsert(
        {
          id: 'default',
          store_name: resolvedName,
          store_address: resolvedAddress,
          latitude: lat,
          longitude: lng,
          rate_per_10km: RATE_PER_10KM,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' },
      )
      .select()
      .single();

    if (error) {
      return res.status(400).json({
        success: false,
        message: 'Gagal menyimpan lokasi toko.',
        error: error.message,
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Lokasi toko Campy berhasil diperbarui.',
      data: {
        name: data.store_name,
        address: data.store_address,
        latitude: data.latitude,
        longitude: data.longitude,
        ratePer10Km: data.rate_per_10km,
      },
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat menyimpan lokasi toko.',
      error: err.message,
    });
  }
}

/**
 * GET /api/location/autocomplete?input=...
 * Jika GOOGLE_MAPS_API_KEY diisi -> pakai Google Places.
 * Jika kosong -> otomatis pakai OpenStreetMap Nominatim (100% gratis tanpa API key).
 */
async function autocompleteAddress(req, res) {
  try {
    const input = String(req.query.input || '').trim();
    if (input.length < 2) {
      return res.status(200).json({ success: true, data: [] });
    }

    const apiKey = getMapsKey();
    if (apiKey) {
      const url = `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(input)}&components=country:id&language=id&key=${encodeURIComponent(apiKey)}`;
      const json = await fetchJson(url);

      if (['OK', 'ZERO_RESULTS'].includes(json.status)) {
        const predictions = (json.predictions || []).map((p) => ({
          placeId: p.place_id,
          description: p.description,
          mainText: p.structured_formatting?.main_text || p.description,
          secondaryText: p.structured_formatting?.secondary_text || '',
        }));
        return res.status(200).json({ success: true, data: predictions });
      }
      console.warn('Google Places fallback to OSM:', json.error_message || json.status);
    }

    // Fallback gratis tanpa API key: OpenStreetMap Nominatim
    const osmUrl = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=id&addressdetails=1&limit=6&accept-language=id&q=${encodeURIComponent(input)}`;
    const osmResults = await fetchJson(osmUrl);
    const list = Array.isArray(osmResults) ? osmResults : [];

    const predictions = list.map((item) => {
      const displayName = item.display_name || item.name || input;
      const parts = displayName.split(',').map((s) => s.trim()).filter(Boolean);
      const mainText = item.name || parts[0] || displayName;
      const secondaryText = parts.slice(1).join(', ');
      const payload = Buffer.from(
        JSON.stringify({
          address: displayName,
          lat: Number.parseFloat(item.lat),
          lng: Number.parseFloat(item.lon),
        }),
      ).toString('base64url');

      return {
        placeId: `osm:${payload}`,
        description: displayName,
        mainText,
        secondaryText,
      };
    });

    return res.status(200).json({
      success: true,
      data: predictions,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Gagal mencari alamat.',
      error: err.message,
    });
  }
}

/**
 * GET /api/location/place-details?placeId=...
 * Ambil alamat lengkap & koordinat (lat, lng) lalu hitung jarak & ongkir.
 */
async function getPlaceDetails(req, res) {
  try {
    const placeId = String(req.query.placeId || '').trim();
    if (!placeId) {
      return res.status(400).json({
        success: false,
        message: 'placeId wajib disertakan.',
      });
    }

    if (placeId.startsWith('osm:')) {
      const encoded = placeId.slice(4);
      const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      const lat = Number(decoded.lat);
      const lng = Number(decoded.lng);
      const address = decoded.address || '';
      const delivery = await calculateDistanceFromStore(lat, lng);

      return res.status(200).json({
        success: true,
        data: {
          placeId,
          address,
          latitude: lat,
          longitude: lng,
          distanceKm: delivery.distanceKm,
          durationText: delivery.durationText,
          deliveryFee: delivery.deliveryFee,
          ratePer10Km: RATE_PER_10KM,
          source: delivery.source,
        },
      });
    }

    const apiKey = getMapsKey();
    if (!apiKey) {
      return res.status(400).json({
        success: false,
        message: 'GOOGLE_MAPS_API_KEY belum dikonfigurasi di server.',
      });
    }

    const url = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(placeId)}&fields=formatted_address,geometry,name&language=id&key=${encodeURIComponent(apiKey)}`;
    const json = await fetchJson(url);

    if (json.status !== 'OK' || !json.result?.geometry?.location) {
      return res.status(400).json({
        success: false,
        message: json.error_message || `Gagal mengambil detail tempat: ${json.status}`,
      });
    }

    const { lat, lng } = json.result.geometry.location;
    const address = json.result.formatted_address || json.result.name || '';
    const delivery = await calculateDistanceFromStore(lat, lng);

    return res.status(200).json({
      success: true,
      data: {
        placeId,
        address,
        latitude: lat,
        longitude: lng,
        distanceKm: delivery.distanceKm,
        durationText: delivery.durationText,
        deliveryFee: delivery.deliveryFee,
        ratePer10Km: RATE_PER_10KM,
        source: delivery.source,
      },
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil detail lokasi.',
      error: err.message,
    });
  }
}

/**
 * POST /api/location/calculate-delivery
 * Body: { latitude, longitude }
 */
async function calculateDelivery(req, res) {
  try {
    const lat = req.body.latitude ?? req.body.lat;
    const lng = req.body.longitude ?? req.body.lng;

    const delivery = await calculateDistanceFromStore(lat, lng);

    return res.status(200).json({
      success: true,
      data: {
        storeAddress: STORE_ADDRESS,
        storeLatitude: STORE_LAT,
        storeLongitude: STORE_LNG,
        latitude: Number(lat),
        longitude: Number(lng),
        distanceKm: delivery.distanceKm,
        durationText: delivery.durationText,
        deliveryFee: delivery.deliveryFee,
        ratePer10Km: RATE_PER_10KM,
        source: delivery.source,
      },
    });
  } catch (err) {
    return res.status(400).json({
      success: false,
      message: err.message || 'Gagal menghitung jarak pengiriman.',
    });
  }
}

module.exports = {
  getStoreInfo,
  updateStoreLocation,
  autocompleteAddress,
  getPlaceDetails,
  calculateDelivery,
  calculateDistanceFromStore,
  computeDeliveryFeeFromKm,
  STORE_LAT,
  STORE_LNG,
  STORE_ADDRESS,
  RATE_PER_10KM,
};
