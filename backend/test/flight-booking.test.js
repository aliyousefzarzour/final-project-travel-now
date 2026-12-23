const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Airline = require('../models/Airline');
const Booking = require('../models/Booking');
const Flight = require('../models/Flight');
const { getTrustedBookingPrice } = require('../services/bookingPricing');
const {
    reserveFlightSeats,
    releaseFlightSeatHoldInSession
} = require('../services/flightReservationService');

function patch(t, target, property, replacement) {
    const original = target[property];
    target[property] = replacement;
    t.after(() => { target[property] = original; });
}

function sessionMock(t) {
    patch(t, mongoose, 'startSession', async () => ({
        withTransaction: async callback => callback(),
        endSession: async () => {}
    }));
}

test('flight booking uniqueness index includes flight id and supported active statuses', () => {
    const [keys, options] = Booking.schema.indexes().find(([indexKeys]) => indexKeys.flightId === 1);

    assert.deepEqual(keys, {
        userId: 1,
        type: 1,
        offerId: 1,
        attractionId: 1,
        flightId: 1,
        travelDate: 1
    });
    assert.deepEqual(options.partialFilterExpression, {
        status: { $in: ['pending', 'confirmed', 'completed'] }
    });
});

test('flight checkout uses the booking price snapshot and the EGP fee calculation', async t => {
    patch(t, Flight, 'findOne', async () => ({
        _id: 'flight-id',
        airlineId: 'airline-id',
        price: 2500,
        currency: 'EGP',
        isActive: true,
        status: 'scheduled',
        departureDate: new Date(Date.now() + 86400000)
    }));
    patch(t, Airline, 'findOne', async () => ({
        status: 'approved',
        isActive: true
    }));

    const result = await getTrustedBookingPrice({
        type: 'flight',
        flightId: 'flight-id',
        unitPrice: 1000,
        travelers: 2
    }, 'traveler-id');

    assert.deepEqual(result, { amount: 2380, currency: 'EGP' });
});

test('flight checkout rejects USD fares even when a price snapshot exists', async t => {
    patch(t, Flight, 'findOne', async () => ({
        _id: 'flight-id',
        airlineId: 'airline-id',
        currency: 'USD',
        isActive: true,
        status: 'scheduled',
        departureDate: new Date(Date.now() + 86400000)
    }));
    patch(t, Airline, 'findOne', async () => ({
        status: 'approved',
        isActive: true
    }));

    await assert.rejects(
        getTrustedBookingPrice({
            type: 'flight',
            flightId: 'flight-id',
            unitPrice: 1000,
            travelers: 1
        }, 'traveler-id'),
        /Only EGP flight bookings are supported/
    );
});

test('flight seat reservation atomically decrements requested seats before checkout', async t => {
    sessionMock(t);
    const booking = {
        _id: 'booking-id',
        flightId: 'flight-id',
        travelers: 3
    };
    const flight = {
        _id: 'flight-id',
        airlineId: 'airline-id'
    };
    let flightFilter;
    let flightUpdate;
    let bookingUpdate;

    patch(t, Booking, 'findOne', () => ({ session: async () => booking }));
    patch(t, Flight, 'findOne', () => ({ session: async () => flight }));
    patch(t, Airline, 'findOne', () => ({ session: async () => ({ _id: 'airline-id' }) }));
    patch(t, Flight, 'updateOne', async (filter, update) => {
        flightFilter = filter;
        flightUpdate = update;
        return { modifiedCount: 1 };
    });
    patch(t, Booking, 'updateOne', async (_filter, update) => {
        bookingUpdate = update;
        return { modifiedCount: 1 };
    });

    await reserveFlightSeats('booking-id', 'payment-id');

    assert.deepEqual(flightFilter, { _id: 'flight-id', availableSeats: { $gte: 3 } });
    assert.deepEqual(flightUpdate, { $inc: { availableSeats: -3 } });
    assert.deepEqual(bookingUpdate, { $set: { seatsReserved: true } });
});

test('flight seat reservation rejects a sold-out request without marking seats held', async t => {
    sessionMock(t);
    let bookingMarked = false;
    patch(t, Booking, 'findOne', () => ({
        session: async () => ({ _id: 'booking-id', flightId: 'flight-id', travelers: 2 })
    }));
    patch(t, Flight, 'findOne', () => ({
        session: async () => ({ _id: 'flight-id', airlineId: 'airline-id' })
    }));
    patch(t, Airline, 'findOne', () => ({ session: async () => ({ _id: 'airline-id' }) }));
    patch(t, Flight, 'updateOne', async () => ({ modifiedCount: 0 }));
    patch(t, Booking, 'updateOne', async () => {
        bookingMarked = true;
        return { modifiedCount: 1 };
    });

    await assert.rejects(
        reserveFlightSeats('booking-id', 'payment-id'),
        error => error.message === 'FLIGHT_SOLD_OUT'
    );
    assert.equal(bookingMarked, false);
});

test('failed flight checkout releases the reserved seats exactly once', async t => {
    sessionMock(t);
    const booking = {
        _id: 'booking-id',
        flightId: 'flight-id',
        travelers: 2
    };
    let releasedBooking;
    let capacityRestore;
    patch(t, Booking, 'findOneAndUpdate', async (_filter, update) => {
        releasedBooking = { ...booking, seatsReserved: update.$set.seatsReserved };
        return releasedBooking;
    });
    patch(t, Flight, 'updateOne', async (_filter, update) => {
        capacityRestore = update;
        return { matchedCount: 1 };
    });

    const released = await releaseFlightSeatHoldInSession(booking, {}, 'payment-id');

    assert.equal(released, true);
    assert.equal(releasedBooking.seatsReserved, false);
    assert.deepEqual(capacityRestore, { $inc: { availableSeats: 2 } });
});
