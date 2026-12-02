const express = require('express');
const router = express.Router();
const locationController = require('../controllers/locationController');

router.get('/store', locationController.getStoreInfo);
router.get('/autocomplete', locationController.autocompleteAddress);
router.get('/place-details', locationController.getPlaceDetails);
router.post('/calculate-delivery', locationController.calculateDelivery);

module.exports = router;
