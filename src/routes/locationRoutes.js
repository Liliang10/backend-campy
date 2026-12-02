const express = require('express');
const router = express.Router();
const locationController = require('../controllers/locationController');
const { requireAuth, requireRole } = require('../middlewares/auth');

router.get('/store', locationController.getStoreInfo);
router.put(
  '/store',
  requireAuth,
  requireRole('admin', 'super_admin', 'superadmin'),
  locationController.updateStoreLocation,
);
router.get('/autocomplete', locationController.autocompleteAddress);
router.get('/place-details', locationController.getPlaceDetails);
router.post('/calculate-delivery', locationController.calculateDelivery);

module.exports = router;
