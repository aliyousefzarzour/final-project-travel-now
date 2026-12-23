const express = require('express');
const router = express.Router();
const upload = require('../middleware/upload');
const controller = require('../controllers/airlineController');
const { authMiddleware, requireRole } = require('../middleware/auth');

router.get('/', controller.getApproved);
router.get('/flights/search', controller.searchFlights);
router.get('/flights/my', authMiddleware, requireRole('airline'), controller.listMyFlights);
router.get('/flights/bookings/my', authMiddleware, requireRole('airline'), controller.listMyBookings);
router.get('/flights/:id', controller.getPublicFlight);
router.get('/pending', authMiddleware, requireRole('admin'), controller.getPending);
router.get('/status', controller.getStatus);
router.post('/:id/recover', authMiddleware, requireRole('admin'), controller.recoverApprovedAccount);

router.post('/register', upload.fields([
    { name: 'logo', maxCount: 1 },
    { name: 'docCommercial', maxCount: 1 },
    { name: 'docCivilAviation', maxCount: 1 },
    { name: 'docTax', maxCount: 1 },
    { name: 'docOwnerId', maxCount: 1 }
]), controller.register);

router.post('/flights', authMiddleware, requireRole('airline'), controller.createFlight);
router.put('/flights/:id', authMiddleware, requireRole('airline'), controller.updateFlight);
router.delete('/flights/:id', authMiddleware, requireRole('airline'), controller.deleteFlight);

router.get('/:id', authMiddleware, controller.getById);
router.put('/:id/approve', authMiddleware, requireRole('admin'), controller.approve);
router.put('/:id/reject', authMiddleware, requireRole('admin'), controller.reject);

module.exports = router;
