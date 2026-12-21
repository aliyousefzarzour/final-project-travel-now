const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const Company = require('../models/Company');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const Review = require('../models/Review');
const Feedback = require('../models/Feedback');
const Offer = require('../models/Offer');
const Attraction = require('../models/Attraction');
const Post = require('../models/Post');
const adminController = require('../controllers/adminController');

function patch(t, target, property, replacement) {
    const original = target[property];
    target[property] = replacement;
    t.after(() => { target[property] = original; });
}

function response() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        }
    };
}

test('admin analytics includes every booked destination and groups known aliases', async t => {
    patch(t, User, 'countDocuments', async () => 12);
    patch(t, Company, 'countDocuments', async filter => filter?.status === 'pending' ? 2 : 3);
    patch(t, Booking, 'countDocuments', async () => 13);
    patch(t, Payment, 'aggregate', async () => [{ total: 4200 }]);
    patch(t, Review, 'countDocuments', async () => 5);
    patch(t, Feedback, 'countDocuments', async () => 2);
    patch(t, Attraction, 'find', () => ({
        select() {
            return this;
        },
        lean: async () => [{ name: 'Karnak Temple Complex', governorate: 'Luxor' }]
    }));

    const now = new Date();
    const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    patch(t, Booking, 'aggregate', async pipeline => {
        if (pipeline.some(stage => stage.$lookup)) {
            const lookups = pipeline.filter(stage => stage.$lookup).map(stage => stage.$lookup.from);
            assert.deepEqual(lookups, [Offer.collection.name, Attraction.collection.name, Post.collection.name]);
            return [
                { _id: 'Luxor', bookings: 4 },
                { _id: 'luxor', bookings: 1 },
                { _id: 'Karnak Temple Complex', bookings: 3 },
                { _id: 'Cairo', bookings: 2 },
                { _id: 'aaaaa', bookings: 1 },
                { _id: 'mohamed ali', bookings: 1 },
                { _id: null, bookings: 1 }
            ];
        }
        return [{ _id: currentMonth, bookings: 3 }];
    });

    const res = response();
    await adminController.getAnalytics({}, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.analytics.totalUsers, 12);
    assert.equal(res.body.analytics.totalCompanies, 3);
    assert.equal(res.body.analytics.pendingCompanyApplications, 2);
    assert.equal(res.body.analytics.totalBookings, 13);
    assert.equal(res.body.analytics.revenue, 4200);
    assert.equal(res.body.analytics.bookingsTrend.labels.length, 12);
    assert.equal(res.body.analytics.bookingsTrend.values.length, 12);
    assert.equal(res.body.analytics.bookingsTrend.values[11], 3);
    const destinations = new Map(res.body.analytics.topDestinations.map(item => [item.label, item.value]));
    assert.equal(destinations.size, 6);
    assert.equal(destinations.get('Luxor'), 5);
    assert.equal(destinations.get('Karnak Temple Complex'), 3);
    assert.equal(destinations.get('Cairo'), 2);
    assert.equal(destinations.get('Pyramids of Giza'), 1);
    assert.equal(destinations.get('Mosque of Muhammad Ali, Cairo'), 1);
    assert.equal(destinations.get('Unknown destination'), 1);
});

test('admin analytics summary returns card totals without running chart queries', async t => {
    patch(t, User, 'countDocuments', async () => 12);
    patch(t, Company, 'countDocuments', async filter => filter?.status === 'pending' ? 2 : 3);
    patch(t, Booking, 'countDocuments', async () => 13);
    patch(t, Payment, 'aggregate', async () => [{ total: 4200 }]);
    patch(t, Review, 'countDocuments', async () => 5);
    patch(t, Feedback, 'countDocuments', async () => 2);
    patch(t, Booking, 'aggregate', async () => {
        throw new Error('Chart aggregation should not run for summary requests');
    });
    patch(t, Attraction, 'find', () => {
        throw new Error('Attraction lookup should not run for summary requests');
    });

    const res = response();
    await adminController.getAnalyticsSummary({}, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.analytics, {
        totalUsers: 12,
        totalCompanies: 3,
        pendingCompanyApplications: 2,
        totalBookings: 13,
        revenue: 4200,
        totalReviews: 5,
        totalFeedback: 2
    });
});

test('admin analytics reports database errors instead of showing false zeroes', async t => {
    patch(t, User, 'countDocuments', async () => 0);
    patch(t, Company, 'countDocuments', async () => 0);
    patch(t, Booking, 'countDocuments', async () => 0);
    patch(t, Payment, 'aggregate', async () => []);
    patch(t, Review, 'countDocuments', async () => 0);
    patch(t, Feedback, 'countDocuments', async () => 0);
    patch(t, Attraction, 'find', () => ({
        select() {
            return this;
        },
        lean: async () => []
    }));
    patch(t, Booking, 'aggregate', async () => {
        throw new Error('Database unavailable');
    });

    const res = response();
    await adminController.getAnalytics({}, res);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'Unable to load analytics');
});
