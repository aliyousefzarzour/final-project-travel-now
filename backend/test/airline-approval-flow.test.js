'use strict';

const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const databaseName = `tn_air_approve_${crypto.randomBytes(16).toString('hex')}`;
const mongoUri = `mongodb://127.0.0.1:27017/${databaseName}`;
const originalEnvironment = new Map();
let app;
let User;
let Airline;
let EmailVerificationToken;
let emailService;
let originalSendEmail;
let config;
let connection;
let connectionAttempted = false;
let ownsDatabase = false;
const sentEmails = [];

function assertTestDatabase() {
    assert.ok(ownsDatabase, 'Refusing to operate on a database not owned by this test');
    assert.equal(connection, mongoose.connection);
    assert.equal(connection.readyState, 1);
    assert.equal(connection.host, '127.0.0.1');
    assert.equal(connection.port, 27017);
    assert.equal(connection.name, databaseName);
    assert.equal(connection.db.databaseName, databaseName);
    assert.match(databaseName, /^tn_air_approve_[a-f0-9]{32}$/);
}

function post(endpoint, body) {
    assertTestDatabase();
    return request(app)
        .post(`/api/${endpoint}`)
        .send(body)
        .timeout({ response: 10_000, deadline: 15_000 });
}

describe('airline approval and login flow (isolated local MongoDB)', { concurrency: false }, () => {
    before(async () => {
        assert.equal(mongoose.connection.readyState, 0, 'Refusing to reuse an existing Mongo connection');
        for (const [key, value] of Object.entries({
            NODE_ENV: 'test',
            MONGODB_URI: mongoUri,
            JWT_SECRET: crypto.randomBytes(32).toString('hex')
        })) {
            originalEnvironment.set(key, process.env[key]);
            process.env[key] = value;
        }

        connectionAttempted = true;
        try {
            await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 3000 });
        } catch (error) {
            throw new Error('Airline approval tests require MongoDB at 127.0.0.1:27017; no remote or download fallback is used.', { cause: error });
        }
        connection = mongoose.connection;
        assert.deepEqual(await connection.db.listCollections({}, { nameOnly: true }).toArray(), [],
            'Refusing to use or drop an already-populated database');
        ownsDatabase = true;
        assertTestDatabase();

        emailService = require('../services/emailService');
        originalSendEmail = emailService.sendEmail;
        emailService.sendEmail = async (to, subject) => {
            sentEmails.push({ to, subject });
            return { accepted: [to], rejected: [] };
        };

        User = require('../models/User');
        Airline = require('../models/Airline');
        EmailVerificationToken = require('../models/EmailVerificationToken');
        config = require('../config');
        app = express();
        app.use(express.json());
        app.use('/api/airlines', require('../routes/airlines'));
        app.use('/api/auth', require('../routes/auth'));
        await Promise.all([User.init(), Airline.init(), EmailVerificationToken.init()]);
    });

    beforeEach(async () => {
        assertTestDatabase();
        await Promise.all([User.deleteMany({}), Airline.deleteMany({}), EmailVerificationToken.deleteMany({})]);
        sentEmails.length = 0;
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
            for (const [key, value] of originalEnvironment) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
        }
    });

    it('submits immediately, keeps login blocked while pending, then permits login after admin approval', async () => {
        const suffix = crypto.randomBytes(6).toString('hex');
        const fields = {
            airlineName: `Approval Test Airline ${suffix}`,
            ownerName: 'Approval Test Owner',
            email: `airline_${suffix}@example.com`,
            phone: '+201000000000',
            iataCode: `A${suffix.slice(0, 2).toUpperCase()}`,
            icaoCode: `T${suffix.slice(0, 3).toUpperCase()}`,
            country: 'Egypt',
            address: 'Cairo, Egypt',
            commercialReg: 'CR-TEST',
            civilAviationLicense: 'CA-TEST',
            taxCard: 'TAX-TEST',
            description: 'Approval flow integration test',
            password: `Airline!${suffix}Password`,
            confirmPassword: `Airline!${suffix}Password`
        };

        const submitted = await request(app)
            .post('/api/airlines/register')
            .field(fields)
            .expect(201);
        assert.equal(submitted.body.applicationStatus, 'pending');
        assert.equal(Object.hasOwn(submitted.body, 'requiresEmailVerification'), false);
        assert.equal(sentEmails.length, 0, 'Registration must not depend on verification email delivery');
        assert.equal(await EmailVerificationToken.countDocuments({ email: fields.email }), 0);

        const statusWhilePending = await request(app)
            .get('/api/airlines/status')
            .query({ email: fields.email })
            .expect(200);
        assert.equal(statusWhilePending.body.status, 'pending');

        const pendingLogin = await post('auth/login', {
            email: fields.email,
            password: fields.password
        }).expect(403);
        assert.equal(pendingLogin.body.status, 'pending');
        assert.equal(pendingLogin.body.airlineName, fields.airlineName);

        const adminToken = jwt.sign(
            { id: new mongoose.Types.ObjectId().toString(), email: 'admin@example.com', role: 'admin' },
            config.JWT_SECRET
        );
        await request(app)
            .put(`/api/airlines/${submitted.body.airline._id}/approve`)
            .set('Authorization', `Bearer ${adminToken}`)
            .expect(200);

        const approvedStatus = await request(app)
            .get('/api/airlines/status')
            .query({ email: fields.email })
            .expect(200);
        assert.equal(approvedStatus.body.status, 'approved');

        const login = await post('auth/login', {
            email: fields.email,
            password: fields.password
        }).expect(200);
        assert.equal(login.body.user.role, 'airline');
        assert.equal(typeof login.body.token, 'string');

        const airlineToken = login.body.token;
        const flight = await request(app)
            .post('/api/airlines/flights')
            .set('Authorization', `Bearer ${airlineToken}`)
            .send({
                flightNumber: `TN${suffix.slice(0, 6).toUpperCase()}`,
                departureAirport: 'CAI',
                arrivalAirport: 'DXB',
                departureDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
                arrivalDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 3 * 60 * 60 * 1000).toISOString(),
                availableSeats: 120,
                price: 3500,
                currency: 'EGP'
            })
            .expect(201);
        assert.equal(flight.body.flight.flightNumber, `TN${suffix.slice(0, 6).toUpperCase()}`);

        await request(app)
            .post('/api/airlines/flights')
            .set('Authorization', `Bearer ${airlineToken}`)
            .send({
                flightNumber: 'INVALID',
                departureAirport: 'CAI',
                arrivalAirport: 'CAI',
                departureDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
                arrivalDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 3 * 60 * 60 * 1000).toISOString(),
                availableSeats: 0,
                price: -1,
                currency: 'EGP'
            })
            .expect(400);
    });

    it('rejects duplicate email and IATA applications without creating records', async () => {
        const suffix = crypto.randomBytes(6).toString('hex');
        const fields = {
            airlineName: `Unique IATA Airline ${suffix}`,
            ownerName: 'Duplicate Test Owner',
            email: `unique_${suffix}@example.com`,
            phone: '+201000000000',
            iataCode: `Z${suffix.slice(0, 2).toUpperCase()}`,
            icaoCode: `ZZ${suffix.slice(0, 2).toUpperCase()}`,
            country: 'Egypt',
            address: 'Cairo, Egypt',
            commercialReg: 'CR-TEST',
            civilAviationLicense: 'CA-TEST',
            taxCard: 'TAX-TEST',
            description: 'Duplicate validation integration test',
            password: `Airline!${suffix}Password`,
            confirmPassword: `Airline!${suffix}Password`
        };

        await request(app).post('/api/airlines/register').field(fields).expect(201);
        assert.equal(await User.countDocuments({ email: fields.email }), 1);
        assert.equal(await Airline.countDocuments({ iataCode: fields.iataCode }), 1);

        await request(app).post('/api/airlines/register').field({
            ...fields,
            email: `other_${suffix}@example.com`
        }).expect(409);
        assert.equal(await User.countDocuments({ email: `other_${suffix}@example.com` }), 0);
        assert.equal(await Airline.countDocuments({ iataCode: fields.iataCode }), 1);
    });

    it('allows an admin to recover an approved orphaned airline account', async () => {
        const suffix = crypto.randomBytes(6).toString('hex');
        const email = `orphan_${suffix}@example.com`;
        const iataCode = `R${suffix.slice(0, 2).toUpperCase()}`;
        const airline = await Airline.create({
            airlineName: `Orphan Airline ${suffix}`,
            ownerName: 'Orphan Owner',
            email,
            phone: '+201000000000',
            whatsapp: '+201000000000',
            address: 'Cairo',
            iataCode,
            icaoCode: `R${suffix.slice(0, 3).toUpperCase()}`,
            commercialReg: 'CR-TEST',
            civilAviationLicense: 'CA-TEST',
            taxCard: 'TAX-TEST',
            description: 'Orphan recovery test',
            status: 'approved',
            verified: true,
            isActive: true
        });

        const adminToken = jwt.sign(
            { id: new mongoose.Types.ObjectId().toString(), email: 'admin@example.com', role: 'admin' },
            config.JWT_SECRET
        );
        await request(app)
            .post(`/api/airlines/${airline._id}/recover`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ password: `Recovered!${suffix}` })
            .expect(200);

        const user = await User.findOne({ email }).select('+password');
        assert.ok(user);
        assert.equal(user.role, 'airline');
        assert.equal(user.isActive, true);
        assert.equal(user.isEmailVerified, true);
        assert.equal(await user.comparePassword(`Recovered!${suffix}`), true);
        const updatedAirline = await Airline.findById(airline._id);
        assert.equal(String(updatedAirline.userId), String(user._id));
        assert.equal(updatedAirline.status, 'approved');

        const login = await post('auth/login', {
            email,
            password: `Recovered!${suffix}`
        }).expect(200);
        assert.equal(login.body.user.role, 'airline');
    });

    it('repairs an approved orphan through the first successful login', async () => {
        const suffix = crypto.randomBytes(6).toString('hex');
        const email = `login_recovery_${suffix}@example.com`;
        const airline = await Airline.create({
            airlineName: `Login Recovery Airline ${suffix}`,
            ownerName: 'Login Recovery Owner',
            email,
            phone: '+201000000000',
            whatsapp: '+201000000000',
            address: 'Cairo',
            iataCode: `L${suffix.slice(0, 2).toUpperCase()}`,
            icaoCode: `L${suffix.slice(0, 3).toUpperCase()}`,
            commercialReg: 'CR-TEST',
            civilAviationLicense: 'CA-TEST',
            taxCard: 'TAX-TEST',
            description: 'Login recovery test',
            status: 'approved',
            verified: true,
            isActive: true
        });

        assert.equal(await User.countDocuments({ email }), 0);
        const password = `LoginRecovery!${suffix}`;
        const login = await post('auth/login', { email, password }).expect(200);
        assert.equal(login.body.user.role, 'airline');
        assert.equal(typeof login.body.token, 'string');

        const user = await User.findOne({ email }).select('+password');
        assert.ok(user);
        assert.equal(await user.comparePassword(password), true);
        assert.equal(user.role, 'airline');
        assert.equal(user.isActive, true);
        const updatedAirline = await Airline.findById(airline._id);
        assert.equal(String(updatedAirline.userId), String(user._id));
    });
});
