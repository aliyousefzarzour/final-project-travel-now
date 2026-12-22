const Booking = require('../models/Booking');
const User = require('../models/User');
const { sendEmail, tripReminderEmailHtml } = require('../services/emailService');

function getThreeDayWindow(now = new Date()) {
    const reminderStart = new Date(now);
    reminderStart.setUTCHours(0, 0, 0, 0);
    reminderStart.setUTCDate(reminderStart.getUTCDate() + 3);

    const reminderEnd = new Date(reminderStart);
    reminderEnd.setUTCHours(23, 59, 59, 999);
    return { reminderStart, reminderEnd };
}

exports.sendTripReminders = async (req, res) => {
    if (process.env.CRON_SECRET) {
        const authorization = req.headers.authorization || '';
        const bearerToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
        if (bearerToken !== process.env.CRON_SECRET) {
            return res.status(401).json({ message: 'Unauthorized' });
        }
    }

    try {
        const { reminderStart, reminderEnd } = getThreeDayWindow();
        const bookings = await Booking.find({
            status: 'confirmed',
            travelDate: { $gte: reminderStart, $lte: reminderEnd },
            reminderSentAt: null
        }).limit(500);

        let sent = 0;
        let failed = 0;
        for (const booking of bookings) {
            const claimed = await Booking.findOneAndUpdate(
                { _id: booking._id, reminderSentAt: null },
                { $set: { reminderSentAt: new Date() } },
                { new: false }
            );
            if (!claimed) continue;

            const user = await User.findById(booking.userId).select('fullName email').catch(() => null);
            const recipientEmail = booking.contactInfo?.email || user?.email;
            if (!recipientEmail) {
                failed += 1;
                await Booking.updateOne({ _id: booking._id }, { $unset: { reminderSentAt: 1 } });
                continue;
            }

            try {
                await sendEmail(
                    recipientEmail,
                    'TravelNow Trip Reminder - 3 Days Remaining',
                    tripReminderEmailHtml(user?.fullName || booking.contactInfo?.name || 'Traveler', booking)
                );
                sent += 1;
            } catch (error) {
                failed += 1;
                await Booking.updateOne({ _id: booking._id }, { $unset: { reminderSentAt: 1 } });
                console.error(`[TripReminder] Failed for booking ${booking._id}:`, error.message);
            }
        }

        res.json({ sent, failed, window: { start: reminderStart, end: reminderEnd } });
    } catch (error) {
        res.status(500).json({ message: 'Unable to send trip reminders', error: error.message });
    }
};

exports.getThreeDayWindow = getThreeDayWindow;
