const test = require('node:test');
const assert = require('node:assert/strict');
const Booking = require('../models/Booking');
const { getThreeDayWindow } = require('../controllers/tripReminderController');

test('three-day reminder window covers the same UTC calendar date', () => {
    const now = new Date('2026-12-22T10:30:00.000Z');
    const { reminderStart, reminderEnd } = getThreeDayWindow(now);

    assert.equal(reminderStart.toISOString(), '2026-12-25T00:00:00.000Z');
    assert.equal(reminderEnd.toISOString(), '2026-12-25T23:59:59.999Z');
});

test('booking schema records one reminder delivery timestamp', () => {
    const booking = new Booking({
        userId: '507f1f77bcf86cd799439011',
        type: 'attraction',
        title: 'Pyramids',
        amount: 100,
        travelDate: '2026-12-25'
    });

    assert.equal(booking.reminderSentAt, null);
    assert.equal(booking.schema.path('reminderSentAt').instance, 'Date');
});
