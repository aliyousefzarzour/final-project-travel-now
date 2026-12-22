const express = require('express');
const router = express.Router();
const controller = require('../controllers/tripReminderController');

router.get('/', controller.sendTripReminders);

module.exports = router;
