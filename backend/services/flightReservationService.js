const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Flight = require('../models/Flight');
const Airline = require('../models/Airline');

async function reserveFlightSeats(bookingId, paymentId) {
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const booking = await Booking.findOne({
                _id: bookingId,
                status: 'pending',
                type: 'flight',
                paymentId: String(paymentId),
                seatsReserved: false
            }).session(session);
            if (!booking) throw new Error('FLIGHT_BOOKING_NOT_ELIGIBLE');

            const flight = await Flight.findOne({
                _id: booking.flightId,
                isActive: true,
                status: 'scheduled',
                departureDate: { $gt: new Date() },
                currency: 'EGP'
            }).session(session);
            if (!flight) throw new Error('FLIGHT_NOT_AVAILABLE');

            const airline = await Airline.findOne({
                _id: flight.airlineId,
                status: 'approved',
                isActive: true
            }).session(session);
            if (!airline) throw new Error('FLIGHT_NOT_AVAILABLE');

            const reserved = await Flight.updateOne(
                { _id: flight._id, availableSeats: { $gte: booking.travelers } },
                { $inc: { availableSeats: -booking.travelers } },
                { session }
            );
            if (reserved.modifiedCount !== 1) throw new Error('FLIGHT_SOLD_OUT');

            const marked = await Booking.updateOne(
                {
                    _id: booking._id,
                    status: 'pending',
                    paymentId: String(paymentId),
                    seatsReserved: false
                },
                { $set: { seatsReserved: true } },
                { session }
            );
            if (marked.modifiedCount !== 1) throw new Error('FLIGHT_BOOKING_NOT_ELIGIBLE');
        });
    } finally {
        await session.endSession();
    }
}

async function releaseFlightSeatHoldInSession(booking, session, paymentId) {
    const filter = {
        _id: booking._id,
        type: 'flight',
        status: 'pending',
        seatsReserved: true
    };
    if (paymentId) filter.paymentId = String(paymentId);

    const released = await Booking.findOneAndUpdate(
        filter,
        {
            $set: { seatsReserved: false },
            ...(paymentId ? { $unset: { paymentId: 1 } } : {})
        },
        { new: true, session }
    );

    if (!released) {
        if (paymentId) {
            await Booking.updateOne(
                { _id: booking._id, status: 'pending', paymentId: String(paymentId) },
                { $unset: { paymentId: 1 } },
                { session }
            );
        }
        return false;
    }

    const restored = await Flight.updateOne(
        { _id: released.flightId },
        { $inc: { availableSeats: released.travelers } },
        { session }
    );
    if (restored.matchedCount !== 1) throw new Error('FLIGHT_RESERVATION_RELEASE_FAILED');
    return true;
}

module.exports = { reserveFlightSeats, releaseFlightSeatHoldInSession };
