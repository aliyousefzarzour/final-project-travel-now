const Airline = require('../models/Airline');
const Flight = require('../models/Flight');
const User = require('../models/User');
const Company = require('../models/Company');
const PendingAirlineRegistration = require('../models/PendingAirlineRegistration');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { sendEmail, verificationEmailHtml } = require('../services/emailService');

function emailWasAccepted(delivery, email) {
    return Boolean(
        delivery &&
        !delivery.demo &&
        Array.isArray(delivery.accepted) &&
        delivery.accepted.some(address => String(address).toLowerCase() === email) &&
        !delivery.rejected?.length
    );
}

exports.register = async (req, res) => {
    try {
        const data = req.body || {};
        const email = String(data.email || '').trim().toLowerCase();
        const password = String(data.password || '');
        const confirmPassword = String(data.confirmPassword || '');
        const iataCode = String(data.iataCode || '').trim().toUpperCase();
        const requiredFields = [
            'airlineName', 'ownerName', 'phone', 'address',
            'commercialReg', 'civilAviationLicense', 'taxCard', 'description'
        ];
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'A valid email is required' });
        if (requiredFields.some(field => !String(data[field] || '').trim())) {
            return res.status(400).json({ message: 'Please complete all required airline information' });
        }
        if (!password || password.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters' });
        if (password !== confirmPassword) return res.status(400).json({ message: 'Passwords do not match' });
        if (!/^[A-Z0-9]{2,3}$/.test(iataCode)) return res.status(400).json({ message: 'A valid IATA code is required' });

        const [existingUser, existingCompany, existingAirline, existingIata] = await Promise.all([
            User.exists({ email }),
            Company.exists({ email }),
            Airline.exists({ email }),
            Airline.exists({ iataCode })
        ]);
        if (existingUser || existingCompany || existingAirline || existingIata) {
            return res.status(409).json({
                message: existingIata ? 'This airline code is already registered.' : 'Email already registered. Please log in.'
            });
        }

        const previous = await PendingAirlineRegistration.findOne({ email });
        if (previous && previous.nextResendAt > new Date()) {
            return res.status(429).json({ message: 'A verification code was just sent. Please wait before requesting another.' });
        }

        const code = crypto.randomInt(100000, 1000000).toString();
        const [passwordHash, codeHash] = await Promise.all([
            bcrypt.hash(password, 12),
            bcrypt.hash(code, 10)
        ]);
        const registrationId = crypto.randomBytes(32).toString('hex');
        const pending = await PendingAirlineRegistration.findOneAndUpdate(
            { email },
            { $set: {
                registrationId,
                passwordHash,
                codeHash,
                airlineName: String(data.airlineName).trim(),
                ownerName: String(data.ownerName).trim(),
                email,
                phone: String(data.phone).trim(),
                whatsapp: String(data.whatsapp || data.phone).trim(),
                address: String(data.address).trim(),
                country: String(data.country || 'Egypt').trim(),
                iataCode,
                icaoCode: String(data.icaoCode || '').trim().toUpperCase(),
                commercialReg: String(data.commercialReg).trim(),
                civilAviationLicense: String(data.civilAviationLicense).trim(),
                taxCard: String(data.taxCard).trim(),
                website: String(data.website || '').trim(),
                description: String(data.description).trim(),
                expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
                nextResendAt: new Date(Date.now() + 60 * 1000),
                attempts: 0,
                delivered: false
            } },
            { upsert: true, new: true, runValidators: true }
        );

        try {
            const delivery = await sendEmail(
                email,
                'Verify your TravelNow Airline Email',
                verificationEmailHtml(pending.airlineName, code)
            );
            if (!emailWasAccepted(delivery, email)) {
                throw new Error('Verification email was not accepted for delivery');
            }
        } catch (error) {
            await PendingAirlineRegistration.updateOne(
                { _id: pending._id, registrationId },
                { $set: { delivered: false, nextResendAt: new Date() } }
            );
            console.error('[Airline Register] Verification email failed:', error.message);
            return res.status(503).json({ message: 'Unable to send the verification code. No application was sent to the admin. Please try again.' });
        }

        await PendingAirlineRegistration.updateOne(
            { _id: pending._id, registrationId },
            { $set: { delivered: true } }
        );
        res.status(202).json({
            message: 'Enter the code sent to your email to submit the airline application for admin review.',
            requiresEmailVerification: true,
            email,
            registrationId
        });
    } catch (error) {
        console.error('[Airline Register] Failed:', error.message);
        res.status(error.code === 11000 ? 409 : 500).json({
            message: error.code === 11000 ? 'Airline or email already registered' : 'Airline registration failed',
        });
    }
};

exports.resendRegistrationCode = async (req, res) => {
    try {
        const email = String(req.body?.email || '').trim().toLowerCase();
        const registrationId = req.body?.registrationId;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-f0-9]{64}$/i.test(String(registrationId || ''))) {
            return res.status(400).json({ message: 'A valid email and registration are required.' });
        }
        const code = crypto.randomInt(100000, 1000000).toString();
        const codeHash = await bcrypt.hash(code, 10);
        const pending = await PendingAirlineRegistration.findOneAndUpdate(
            { email, registrationId, expiresAt: { $gt: new Date() }, nextResendAt: { $lte: new Date() } },
            { $set: {
                codeHash,
                attempts: 0,
                delivered: false,
                nextResendAt: new Date(Date.now() + 60 * 1000)
            } },
            { new: true }
        );
        if (!pending) {
            const active = await PendingAirlineRegistration.exists({ email, registrationId, expiresAt: { $gt: new Date() } });
            return res.status(active ? 429 : 400).json({
                message: active ? 'Please wait before resending the code.' : 'Registration expired or replaced. Please start again.'
            });
        }

        try {
            const delivery = await sendEmail(
                email,
                'Verify your TravelNow Airline Email',
                verificationEmailHtml(pending.airlineName, code)
            );
            if (!emailWasAccepted(delivery, email)) throw new Error('Email was not accepted');
        } catch (error) {
            await PendingAirlineRegistration.updateOne(
                { _id: pending._id, registrationId },
                { $set: { delivered: false, nextResendAt: new Date() } }
            );
            console.error('[Airline Register] Resend failed:', error.message);
            return res.status(503).json({ message: 'Unable to resend the verification code.' });
        }

        await PendingAirlineRegistration.updateOne({ _id: pending._id, registrationId }, { $set: { delivered: true } });
        res.json({ message: 'A new verification code was sent.', cooldown: 60 });
    } catch (error) {
        console.error('[Airline Register] Resend failed:', error.message);
        res.status(500).json({ message: 'Unable to resend the verification code.' });
    }
};

exports.verifyRegistration = async (req, res) => {
    let consumed;
    let createdUser;
    try {
        const email = String(req.body?.email || '').trim().toLowerCase();
        const registrationId = req.body?.registrationId;
        const code = req.body?.code;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-f0-9]{64}$/i.test(String(registrationId || '')) || !/^\d{6}$/.test(String(code || ''))) {
            return res.status(400).json({ message: 'A valid email, registration, and six-digit code are required.' });
        }
        const pending = await PendingAirlineRegistration.findOneAndUpdate(
            { email, registrationId, delivered: true, expiresAt: { $gt: new Date() }, attempts: { $lt: 5 } },
            { $inc: { attempts: 1 } },
            { new: true }
        ).select('+passwordHash +codeHash');
        if (!pending) {
            return res.status(400).json({ message: 'The code is unavailable, expired, or has too many attempts. Request a new code.' });
        }
        if (!await bcrypt.compare(String(code), pending.codeHash)) {
            return res.status(400).json({ message: `Incorrect code. ${5 - pending.attempts} attempt(s) left.` });
        }

        const [existingUser, existingCompany, existingAirline, existingIata] = await Promise.all([
            User.exists({ email }),
            Company.exists({ email }),
            Airline.exists({ email }),
            Airline.exists({ iataCode: pending.iataCode })
        ]);
        if (existingUser || existingCompany || existingAirline || existingIata) {
            return res.status(409).json({
                message: existingIata ? 'This airline code is already registered.' : 'Email already registered. Please log in.'
            });
        }

        consumed = await PendingAirlineRegistration.findOneAndDelete({
            _id: pending._id,
            email,
            registrationId,
            codeHash: pending.codeHash,
            delivered: true,
            expiresAt: { $gt: new Date() }
        }).select('+passwordHash +codeHash');
        if (!consumed) {
            return res.status(400).json({ message: 'This code has already been used or replaced. Start registration again.' });
        }

        const [user] = await User.insertMany([{
            fullName: consumed.ownerName,
            username: `airline-${consumed.iataCode.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}`,
            email: consumed.email,
            country: consumed.country,
            phone: consumed.phone,
            password: consumed.passwordHash,
            authProvider: 'local',
            role: 'airline',
            isActive: false,
            isEmailVerified: true
        }]);
        createdUser = user;
        const airline = await Airline.create({
            userId: user._id,
            airlineName: consumed.airlineName,
            ownerName: consumed.ownerName,
            email: consumed.email,
            phone: consumed.phone,
            whatsapp: consumed.whatsapp,
            address: consumed.address,
            country: consumed.country,
            iataCode: consumed.iataCode,
            icaoCode: consumed.icaoCode,
            commercialReg: consumed.commercialReg,
            civilAviationLicense: consumed.civilAviationLicense,
            taxCard: consumed.taxCard,
            website: consumed.website,
            description: consumed.description,
            status: 'pending',
            verified: false,
            isActive: true
        });

        return res.status(201).json({
            message: 'Email verified. Your airline application has been sent to the admin for review.',
            verified: true,
            applicationStatus: airline.status
        });
    } catch (error) {
        if (consumed) {
            try {
                if (createdUser) await User.deleteOne({ _id: createdUser._id });
                await PendingAirlineRegistration.collection.insertOne(consumed.toObject());
            } catch (restoreError) {
                console.error('[Airline Verify] Could not restore pending registration:', restoreError.message);
            }
        }
        console.error('[Airline Verify] Registration failed:', error.message);
        return res.status(error.code === 11000 ? 409 : 500).json({
            message: error.code === 11000
                ? 'Email or airline code is already registered.'
                : 'Unable to submit the airline application. Please try again.'
        });
    }
};

exports.getStatus = async (req, res) => {
    try {
        const email = String(req.query.email || '').trim().toLowerCase();
        if (!email) return res.status(400).json({ message: 'Email is required' });
        const airline = await Airline.findOne({ email }).select('airlineName status rejectionReason');
        if (!airline) return res.status(404).json({ message: 'Airline application not found' });
        res.json({ status: airline.status, airlineName: airline.airlineName, reason: airline.rejectionReason });
    } catch (error) {
        res.status(500).json({ message: 'Unable to load airline status' });
    }
};

exports.getPending = async (req, res) => {
    const airlines = await Airline.find({ status: 'pending' }).sort('-createdAt').catch(() => []);
    res.json({ airlines });
};

exports.getApproved = async (req, res) => {
    const airlines = await Airline.find({ status: 'approved', isActive: true }).sort('airlineName').catch(() => []);
    res.json({ airlines });
};

exports.getById = async (req, res) => {
    const airline = await Airline.findById(req.params.id);
    if (!airline) return res.status(404).json({ message: 'Airline not found' });
    if (airline.status !== 'approved' && req.user?.role !== 'admin' && String(req.user?.id) !== String(airline.userId)) {
        return res.status(403).json({ message: 'Airline is not available' });
    }
    res.json({ airline });
};

exports.approve = async (req, res) => {
    const airline = await Airline.findByIdAndUpdate(
        req.params.id,
        { status: 'approved', verified: true, rejectionReason: '', isActive: true },
        { new: true }
    );
    if (!airline) return res.status(404).json({ message: 'Airline not found' });
    if (airline.userId) {
        await User.findByIdAndUpdate(airline.userId, { isActive: true, role: 'airline', isEmailVerified: true }).catch(() => null);
    }
    try {
        await sendEmail(airline.email, 'Your TravelNow airline application was approved', verificationEmailHtml(airline.airlineName, 'APPROVED'));
    } catch (error) {
        console.error('[Airline Approve] Email failed:', error.message);
    }
    res.json({ message: 'Airline approved', airline });
};

exports.reject = async (req, res) => {
    const reason = String(req.body.reason || '').trim();
    if (!reason) return res.status(400).json({ message: 'A rejection reason is required' });
    const airline = await Airline.findByIdAndUpdate(
        req.params.id,
        { status: 'rejected', verified: false, isActive: false, rejectionReason: reason },
        { new: true }
    );
    if (!airline) return res.status(404).json({ message: 'Airline not found' });
    if (airline.userId) await User.findByIdAndUpdate(airline.userId, { isActive: false }).catch(() => null);
    res.json({ message: 'Airline rejected', airline });
};

async function getOwnAirline(userId) {
    return Airline.findOne({ userId, status: 'approved' }).catch(() => null);
}

exports.searchFlights = async (req, res) => {
    try {
        const departureAirport = String(req.query.departureAirport || '').trim().toUpperCase();
        const arrivalAirport = String(req.query.arrivalAirport || '').trim().toUpperCase();
        const filter = { isActive: true, status: 'scheduled', availableSeats: { $gt: 0 } };
        if (departureAirport) filter.departureAirport = departureAirport;
        if (arrivalAirport) filter.arrivalAirport = arrivalAirport;
        if (req.query.departureDate) {
            const date = new Date(String(req.query.departureDate));
            if (!Number.isNaN(date.getTime())) {
                const start = new Date(date);
                start.setHours(0, 0, 0, 0);
                const end = new Date(date);
                end.setHours(23, 59, 59, 999);
                filter.departureDate = { $gte: start, $lte: end };
            }
        }
        const flights = await Flight.find(filter).populate('airlineId', 'airlineName iataCode logo status').sort('departureDate');
        res.json({
            flights: flights.filter(flight => flight.airlineId?.status === 'approved')
        });
    } catch (error) {
        res.status(500).json({ message: 'Unable to search flights', error: error.message });
    }
};

exports.listMyFlights = async (req, res) => {
    const airline = await getOwnAirline(req.user.id);
    if (!airline) return res.status(403).json({ message: 'Approved airline account required' });
    const flights = await Flight.find({ airlineId: airline._id }).sort('-departureDate');
    res.json({ flights, airline });
};

exports.createFlight = async (req, res) => {
    const airline = await getOwnAirline(req.user.id);
    if (!airline) return res.status(403).json({ message: 'Approved airline account required' });

    const departureDate = new Date(req.body.departureDate);
    const arrivalDate = new Date(req.body.arrivalDate);
    if (Number.isNaN(departureDate.getTime()) || Number.isNaN(arrivalDate.getTime()) || arrivalDate < departureDate) {
        return res.status(400).json({ message: 'Valid departure and arrival dates are required' });
    }

    const flight = await Flight.create({
        airlineId: airline._id,
        flightNumber: req.body.flightNumber,
        departureAirport: req.body.departureAirport,
        arrivalAirport: req.body.arrivalAirport,
        departureDate,
        arrivalDate,
        availableSeats: req.body.availableSeats,
        price: req.body.price,
        currency: req.body.currency || 'EGP'
    });
    res.status(201).json({ flight });
};

exports.updateFlight = async (req, res) => {
    const airline = await getOwnAirline(req.user.id);
    if (!airline) return res.status(403).json({ message: 'Approved airline account required' });
    const flight = await Flight.findOne({ _id: req.params.id, airlineId: airline._id });
    if (!flight) return res.status(404).json({ message: 'Flight not found' });

    ['flightNumber', 'departureAirport', 'arrivalAirport', 'availableSeats', 'price', 'currency', 'status', 'isActive'].forEach(field => {
        if (req.body[field] !== undefined) flight[field] = req.body[field];
    });
    if (req.body.departureDate) flight.departureDate = new Date(req.body.departureDate);
    if (req.body.arrivalDate) flight.arrivalDate = new Date(req.body.arrivalDate);
    await flight.save();
    res.json({ flight });
};

exports.deleteFlight = async (req, res) => {
    const airline = await getOwnAirline(req.user.id);
    if (!airline) return res.status(403).json({ message: 'Approved airline account required' });
    const flight = await Flight.findOneAndDelete({ _id: req.params.id, airlineId: airline._id });
    if (!flight) return res.status(404).json({ message: 'Flight not found' });
    res.json({ message: 'Flight deleted' });
};
