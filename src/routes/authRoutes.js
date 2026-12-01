const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { requireAuth } = require('../middlewares/auth');
const { upload } = require('../controllers/uploadController');

router.post('/register', authController.register);
router.post('/login', authController.login);
router.post('/staff-login', authController.staffLogin);
router.post('/refresh', authController.refreshSession);
router.get('/profile', requireAuth, authController.getProfile);
router.put('/profile', requireAuth, authController.updateProfile);
router.post('/avatar', requireAuth, (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message || 'File upload error',
      });
    }
    next();
  });
}, authController.uploadAvatar);
router.post('/change-password', requireAuth, authController.changePassword);

module.exports = router;
