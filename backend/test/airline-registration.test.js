'use strict';

const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');

const databaseName = `tn_air_reg_${crypto.randomBytes(16).toString('hex')}`;
const mongoUri = `mongodb://127.0.0.1:27017/${databaseName}`;
let app;
let User;
let Airline;
let PendingAirlineRegistration;
let emailService;
let originalSendEmail;
let connection;
let connectionAttempted = false;
let ownsDatabase = false;
let mailMode = 'delivered';
const mailbox = [];

function assertTestDatabase() {
    assert.ok(ownsDatabase, 'Refusing to operate on a database not owned by this test');
    assert.equal(connection, mongoose.connection);
    assert.equal(connection.readyState, 1);
    assert.equal(connection.host, '127.0.0.1');
    assert.equal(connection.port, 27017);
    assert.equal(connection.name, databaseName);
    assert.equal(connection.db.databaseName, databaseName);
    assert.match(databaseName, /^tn_air_reg_[a-f0-9]{32}$/);
}

function registrationFields(overrides = {}) {
    const suffix = crypto.randomBytes(6).toString('hex');
    return {
        airlineName: `Airline ${suffix}`,
        ownerName: 'Registration Test Owner',
        email: `airline_${suffix}@example.com`,
        phone: '+201000000000',
        iataCode: `T${suffix.slice(0, 2).toUpperCase()}`,
        icaoCode: `T${suffix.slice(0, 3).toUpperCase()}`,
        country: 'Egypt',
        address: 'Cairo, Egypt',
        commercialReg: 'CR-TEST',
        civilAviationLicense: 'CA-TEST',
        taxCard: 'TAX-TEST',
        description: 'Airline registration integration test',
        password: `Airline!${suffix}Password`,
        confirmPassword: `Airline!${suffix}Password`,
        ...overrides
    };
}

function post(endpoint, body) {
    assertTestDatabase();
    return request(app)
        .post(`/api/airlines/${endpoint}`)
        .send(body)
        .timeout({ response: 10_000, deadline: 15_000 });
}

function lastMail(email) {
    const message = mailbox.filter(item => item.to === email).at(-1);
    assert.ok(message, `No verification email captured for ${email}`);
    return message;
}

describe('airline email-OTP registration integration (isolated local MongoDB)', { concurrency: false }, () => {
    before(async () => {
        assert.equal(mongoose.connection.readyState, 0, 'Refusing to reuse an existing Mongo connection');
        connectionAttempted = true;
        try {
            await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 3000 });
        } catch (error) {
            throw new Error('Airline registration tests require MongoDB at 127.0.0.1:27017; no remote or download fallback is used.', { cause: error });
        }
        connection = mongoose.connection;
        assert.deepEqual(await connection.db.listCollections({}, { nameOnly: true }).toArray(), [],
            'Refusing to use or drop an already-populated database');
        ownsDatabase = true;
        assertTestDatabase();

        emailService = require('../services/emailService');
        originalSendEmail = emailService.sendEmail;
        emailService.sendEmail = async (to, subject, html) => {
            const matches = [...html.matchAll(/<div\b[^>]*font-family\s*:\s*monospace[^>]*>\s*([0-9]{6})\s*<\/div>/gi)];
            assert.equal(matches.length, 1, 'Expected exactly one six-digit code in the verification email');
            mailbox.push({ to, subject, code: matches[0][1] });
            if (mailMode === 'demo') return { demo: true };
            if (mailMode === 'throw') throw new Error('Simulated email delivery failure');
            return { accepted: [to], rejected: [], messageId: `airline-test-${mailbox.length}` };
        };

        User = require('../models/User');
        Airline = require('../models/Airline');
        PendingAirlineRegistration = require('../models/PendingAirlineRegistration');
        app = express();
        app.use(express.json());
        app.use('/api/airlines', require('../routes/airlines'));
        await Promise.all([User.init(), Airline.init(), PendingAirlineRegistration.init()]);
    });

    beforeEach(async () => {
        assertTestDatabase();
        await Promise.all([User.deleteMany({}), Airline.deleteMany({}), PendingAirlineRegistration.deleteMany({})]);
        mailbox.length = 0;
        mailMode = 'delivered';
    });

    after(async () => {
        try {
            if (ownsDatabase) {
                assertTestDatabase();
                await connection.dropDatabase();
            }
        } finally {
            if (connectionAttempted) await mongoose.disconnect();
            if (originalSendEmail) emailService.sendEmail = originalSendEmail;
        }
    });

    it('does not create an account or admin-visible application until the emailed code is verified', async () => {
        const fields = registrationFields();
        const response = await request(app)
            .post('/api/airlines/register')
            .field(fields)
            .expect(202);

        assert.equal(response.body.requiresEmailVerification, true);
        assert.equal(response.body.email, fields.email);
        assert.match(response.body.registrationId, /^[a-f0-9]{64}$/i);
        const originalCode = lastMail(fields.email).code;
        assert.equal(await User.countDocuments({ email: fields.email }), 0);
        assert.equal(await Airline.countDocuments({ email: fields.email }), 0);

        const pending = await PendingAirlineRegistration.findOne({ email: fields.email }).select('+passwordHash +codeHash');
        assert.ok(pending);
        assert.notEqual(pending.passwordHash, fields.password);
        assert.notEqual(pending.codeHash, lastMail(fields.email).code);

        await post('register/verify', {
            email: fields.email,
            registrationId: response.body.registrationId,
            code: originalCode === '000000' ? '000001' : '000000'
        }).expect(400);
        assert.equal(await User.countDocuments({ email: fields.email }), 0);
        assert.equal(await Airline.countDocuments({ email: fields.email }), 0);
        await post('register/resend', {
            email: fields.email,
            registrationId: response.body.registrationId
        }).expect(429);
        assert.equal(mailbox.length, 1);

        await PendingAirlineRegistration.updateOne({ _id: pending._id }, { $set: { nextResendAt: new Date(0) } });
        await post('register/resend', {
            email: fields.email,
            registrationId: response.body.registrationId
        }).expect(200);
        const replacementCode = lastMail(fields.email).code;
        assert.equal(mailbox.length, 2);

        await post('register/verify', {
            email: fields.email,
            registrationId: response.body.registrationId,
            code: replacementCode
        }).expect(201).then(result => {
            assert.equal(result.body.verified, true);
            assert.equal(result.body.applicationStatus, 'pending');
            assert.equal(Object.hasOwn(result.body, 'token'), false);
        });

        const user = await User.findOne({ email: fields.email }).select('+password');
        const airline = await Airline.findOne({ email: fields.email });
        assert.ok(user);
        assert.equal(user.role, 'airline');
        assert.equal(user.isActive, false);
        assert.equal(user.isEmailVerified, true);
        assert.ok(await user.comparePassword(fields.password));
        assert.ok(airline);
        assert.equal(airline.status, 'pending');
        assert.equal(String(airline.userId), String(user._id));
        assert.equal(await PendingAirlineRegistration.countDocuments({ email: fields.email }), 0);

        await post('register/verify', {
            email: fields.email,
            registrationId: response.body.registrationId,
            code: replacementCode
        }).expect(400);
        assert.equal(await Airline.countDocuments({ email: fields.email }), 1);
    });

    it('fails closed when the verification email is not delivered', async () => {
        mailMode = 'demo';
        const fields = registrationFields();
        const response = await request(app)
            .post('/api/airlines/register')
            .field(fields)
            .expect(503);

        assert.match(response.body.message, /No application was sent to the admin/);
        assert.equal(await User.countDocuments({ email: fields.email }), 0);
        assert.equal(await Airline.countDocuments({ email: fields.email }), 0);
        const pending = await PendingAirlineRegistration.findOne({ email: fields.email });
        assert.ok(pending);
        assert.equal(pending.delivered, false);
    });
});
