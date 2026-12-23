const Airline = require('../models/Airline');
const Flight = require('../models/Flight');
const Booking = require('../models/Booking');
const User = require('../models/User');
const mongoose = require('mongoose');
const { sendEmail, airlineDecisionEmailHtml } = require('../services/emailService');

function filePath(req, fieldName) {
    const file = req.files?.[fieldName]?.[0];
    return file?.path ? `/${file.path.replace(/\\/g, '/')}` : undefined;
}

exports.register = async (req, res) => {
    try {
        const { password, confirmPassword, ...rawData } = req.body;
        const data = Object.fromEntries(Object.entries(rawData).map(([key, value]) => [
            key,
            typeof value === 'string' ? value.trim() : value
        ]));
        if (!password || password.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters' });
        if (password !== confirmPassword) return res.status(400).json({ message: 'Passwords do not match' });

        const required = ['airlineName', 'ownerName', 'email', 'phone', 'address', 'commercialReg', 'civilAviationLicense', 'taxCard', 'description'];
        if (required.some(field => !String(data[field] || '').trim())) {
            return res.status(400).json({ message: 'Please complete all required airline information' });
        }
        const email = String(data.email).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ message: 'A valid email address is required' });
        }
        const iataCode = String(data.iataCode || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{2,3}$/.test(iataCode)) return res.status(400).json({ message: 'A valid IATA code is required' });
        const icaoCode = String(data.icaoCode || '').trim().toUpperCase();
        if (icaoCode && !/^[A-Z0-9]{3,4}$/.test(icaoCode)) {
            return res.status(400).json({ message: 'A valid ICAO code is required' });
        }

        const [existingUser, existingAirline] = await Promise.all([
            User.exists({ email }),
            Airline.exists({ $or: [{ email }, { iataCode }] })
        ]);
        if (existingUser || existingAirline) {
            return res.status(409).json({ message: 'Email or IATA code is already registered' });
        }

        let user;
        let airline;
        try {
            user = await User.create({
                fullName: data.ownerName,
                username: `airline-${iataCode.toLowerCase()}-${Date.now().toString().slice(-6)}`,
                email,
                country: data.country || 'Egypt',
                phone: data.phone,
                password,
                role: 'airline',
                isActive: false,
                isEmailVerified: true
            });
            airline = await Airline.create({
                ...data,
                email,
                iataCode,
                icaoCode,
                whatsapp: data.whatsapp || data.phone,
                userId: user._id,
                status: 'pending',
                logo: filePath(req, 'logo'),
                documents: {
                    commercial: filePath(req, 'docCommercial'),
                    civilAviation: filePath(req, 'docCivilAviation'),
                    tax: filePath(req, 'docTax'),
                    ownerId: filePath(req, 'docOwnerId')
                }
            });
        } catch (error) {
            if (airline?._id) await Airline.deleteOne({ _id: airline._id }).catch(() => null);
            if (user?._id) await User.deleteOne({ _id: user._id }).catch(() => null);
            throw error;
        }

        res.status(201).json({
            message: 'Airline application submitted for admin review',
            airline,
            applicationStatus: airline.status
        });
    } catch (error) {
        res.status(error.code === 11000 ? 409 : 500).json({
            message: error.code === 11000 ? 'Airline or email already registered' : 'Airline registration failed',
            error: error.message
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
    const airlines = await Airline.find({ status: 'approved', isActive: true })
        .select('airlineName iataCode icaoCode')
        .sort('airlineName')
        .catch(() => []);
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
    try {
        const airline = await Airline.findById(req.params.id);
        if (!airline) return res.status(404).json({ message: 'Airline not found' });
        if (!airline.userId) return res.status(409).json({ message: 'Airline account is not linked; approval rejected.' });
        const user = await User.findById(airline.userId);
        if (!user) return res.status(409).json({ message: 'Airline account not found; the application was not approved.' });
        const previousStatus = airline.status;
        const previousActive = airline.isActive;
        const previousVerified = airline.verified;
        const previousReason = airline.rejectionReason;
        const previousUserActive = user.isActive;
        const previousUserVerified = user.isEmailVerified;

        airline.status = 'approved';
        airline.verified = true;
        airline.rejectionReason = '';
        airline.isActive = true;
        user.isActive = true;
        user.role = 'airline';
        user.isEmailVerified = true;
        try {
            await airline.save();
            await user.save();
        } catch (error) {
            airline.status = previousStatus;
            airline.isActive = previousActive;
            airline.verified = previousVerified;
            airline.rejectionReason = previousReason;
            user.isActive = previousUserActive;
            user.isEmailVerified = previousUserVerified;
            await Promise.all([
                airline.save().catch(() => null),
                user.save().catch(() => null)
            ]);
            throw error;
        }
        try {
            await sendEmail(airline.email, 'Your TravelNow airline application was approved', airlineDecisionEmailHtml(airline.airlineName, true));
        } catch (error) {
            console.error('[Airline Approve] Email failed:', error.message);
        }
        return res.json({ message: 'Airline approved', airline });
    } catch (error) {
        console.error('[Airline Approve] Failed:', error.message);
        return res.status(500).json({ message: 'Unable to approve airline' });
    }
};

exports.reject = async (req, res) => {
    const reason = String(req.body.reason || '').trim();
    if (!reason) return res.status(400).json({ message: 'A rejection reason is required' });
    try {
        const airline = await Airline.findById(req.params.id);
        if (!airline) return res.status(404).json({ message: 'Airline not found' });
        const previousStatus = airline.status;
        const previousVerified = airline.verified;
        const previousActive = airline.isActive;
        const previousReason = airline.rejectionReason;
        const user = airline.userId ? await User.findById(airline.userId) : null;
        const previousUserActive = user?.isActive;

        airline.status = 'rejected';
        airline.verified = false;
        airline.isActive = false;
        airline.rejectionReason = reason;
        if (user) user.isActive = false;
        try {
            await airline.save();
            if (user) await user.save();
        } catch (error) {
            airline.status = previousStatus;
            airline.verified = previousVerified;
            airline.isActive = previousActive;
            airline.rejectionReason = previousReason;
            if (user) user.isActive = previousUserActive;
            await Promise.all([
                airline.save().catch(() => null),
                user ? user.save().catch(() => null) : Promise.resolve()
            ]);
            throw error;
        }
        try {
            await sendEmail(airline.email, 'Your TravelNow airline application was rejected', airlineDecisionEmailHtml(airline.airlineName, false, reason));
        } catch (error) {
            console.error('[Airline Reject] Email failed:', error.message);
        }
        return res.json({ message: 'Airline rejected', airline });
    } catch (error) {
        console.error('[Airline Reject] Failed:', error.message);
        return res.status(500).json({ message: 'Unable to reject airline' });
    }
};

exports.recoverApprovedAccount = async (req, res) => {
    const password = String(req.body.password || '');
    if (password.length < 8) {
        return res.status(400).json({ message: 'A password of at least 8 characters is required' });
    }

    try {
        const airline = await Airline.findById(req.params.id);
        if (!airline) return res.status(404).json({ message: 'Airline not found' });
        if (airline.status !== 'approved') {
            return res.status(409).json({ message: 'Only approved airline accounts can be recovered' });
        }

        let user = airline.userId ? await User.findById(airline.userId).select('+password') : null;
        if (!user) {
            user = await User.findOne({ email: airline.email }).select('+password');
        }
        if (user) {
            if (user.role !== 'airline') {
                return res.status(409).json({ message: 'The existing account has a conflicting role' });
            }
            user.password = password;
        } else {
            user = new User({
                fullName: airline.ownerName,
                username: `airline-${String(airline.iataCode).toLowerCase()}-${Date.now().toString().slice(-6)}`,
                email: airline.email,
                country: airline.country || 'Egypt',
                phone: airline.phone,
                password,
                authProvider: 'local',
                role: 'airline',
                isActive: true,
                isEmailVerified: true
            });
        }

        user.role = 'airline';
        user.isActive = true;
        user.isEmailVerified = true;
        await user.save();
        airline.userId = user._id;
        airline.verified = true;
        airline.isActive = true;
        airline.rejectionReason = '';
        await airline.save();

        return res.json({
            message: 'Airline account recovered',
            account: {
                email: user.email,
                role: user.role,
                isActive: user.isActive
            }
        });
    } catch (error) {
        console.error('[Airline Recover] Failed:', error.message);
        return res.status(error.code === 11000 ? 409 : 500).json({
            message: error.code === 11000 ? 'Account or username conflict' : 'Unable to recover airline account'
        });
    }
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
            if (Number.isNaN(date.getTime())) return res.status(400).json({ message: 'A valid departure date is required' });
            const start = new Date(date);
            start.setHours(0, 0, 0, 0);
            const end = new Date(date);
            end.setHours(23, 59, 59, 999);
            filter.departureDate = { $gte: start, $lte: end };
        }
        const flights = await Flight.find(filter)
            .populate('airlineId', 'airlineName iataCode logo status isActive')
            .sort('departureDate');
        res.json({
            flights: flights.filter(flight =>
                flight.airlineId?.status === 'approved' && flight.airlineId?.isActive
            )
        });
    } catch (error) {
        res.status(500).json({ message: 'Unable to search flights', error: error.message });
    }
};

exports.getPublicFlight = async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'Invalid flight id' });
    }

    try {
        const flight = await Flight.findOne({
            _id: req.params.id,
            isActive: true,
            status: 'scheduled',
            departureDate: { $gt: new Date() },
            availableSeats: { $gt: 0 }
        }).populate('airlineId', 'airlineName iataCode logo status isActive');
        if (!flight || flight.airlineId?.status !== 'approved' || !flight.airlineId?.isActive) {
            return res.status(404).json({ message: 'Scheduled flight not found' });
        }
        return res.json({ flight });
    } catch (error) {
        return res.status(500).json({ message: 'Unable to load flight details' });
    }
};

exports.listMyFlights = async (req, res) => {
    const airline = await getOwnAirline(req.user.id);
    if (!airline) return res.status(403).json({ message: 'Approved airline account required' });
    const flights = await Flight.find({ airlineId: airline._id }).sort('-departureDate');
    res.json({ flights, airline });
};

exports.listMyBookings = async (req, res) => {
    const airline = await getOwnAirline(req.user.id);
    if (!airline) return res.status(403).json({ message: 'Approved airline account required' });

    try {
        const flights = await Flight.find({ airlineId: airline._id }).select('_id');
        const bookings = await Booking.find({
            flightId: { $in: flights.map(flight => flight._id) },
            $or: [{ status: 'confirmed' }, { seatsReserved: true }]
        })
            .populate('userId', 'fullName email phone')
            .populate({
                path: 'flightId',
                select: 'flightNumber departureAirport arrivalAirport departureDate arrivalDate',
                populate: { path: 'airlineId', select: 'airlineName iataCode' }
            })
            .sort('-createdAt');
        return res.json({ bookings, airline });
    } catch (error) {
        console.error('[Airline Bookings] Failed:', error.message);
        return res.status(500).json({ message: 'Unable to load flight bookings' });
    }
};

exports.createFlight = async (req, res) => {
    const airline = await getOwnAirline(req.user.id);
    if (!airline) return res.status(403).json({ message: 'Approved airline account required' });

    const flightNumber = String(req.body.flightNumber || '').trim().toUpperCase();
    const departureAirport = String(req.body.departureAirport || '').trim().toUpperCase();
    const arrivalAirport = String(req.body.arrivalAirport || '').trim().toUpperCase();
    const availableSeats = Number(req.body.availableSeats);
    const price = Number(req.body.price);
    if (!/^[A-Z0-9]{2,8}$/.test(flightNumber)) return res.status(400).json({ message: 'A valid flight number is required' });
    if (!/^[A-Z]{3}$/.test(departureAirport) || !/^[A-Z]{3}$/.test(arrivalAirport)) {
        return res.status(400).json({ message: 'Departure and arrival airports must be valid IATA airport codes' });
    }
    if (departureAirport === arrivalAirport) return res.status(400).json({ message: 'Departure and arrival airports must be different' });
    if (!Number.isInteger(availableSeats) || availableSeats < 1) return res.status(400).json({ message: 'Available seats must be at least 1' });
    if (!Number.isFinite(price) || price < 0) return res.status(400).json({ message: 'A valid price is required' });
    if (!['EGP', 'USD'].includes(String(req.body.currency || 'EGP').toUpperCase())) {
        return res.status(400).json({ message: 'Currency must be EGP or USD' });
    }
    const departureDate = new Date(req.body.departureDate);
    const arrivalDate = new Date(req.body.arrivalDate);
    if (Number.isNaN(departureDate.getTime()) || Number.isNaN(arrivalDate.getTime()) || arrivalDate <= departureDate) {
        return res.status(400).json({ message: 'Valid departure and arrival dates are required' });
    }
    if (departureDate <= new Date()) return res.status(400).json({ message: 'Departure date must be in the future' });
    if (await Flight.exists({ flightNumber })) return res.status(409).json({ message: 'Flight number already exists' });

    try {
        const flight = await Flight.create({
            airlineId: airline._id,
            flightNumber,
            departureAirport,
            arrivalAirport,
            departureDate,
            arrivalDate,
            availableSeats,
            price,
            currency: String(req.body.currency || 'EGP').toUpperCase()
        });
        res.status(201).json({ flight });
    } catch (error) {
        res.status(error.code === 11000 ? 409 : 500).json({
            message: error.code === 11000 ? 'Flight number already exists' : 'Unable to create flight'
        });
    }
};

exports.updateFlight = async (req, res) => {
    const airline = await getOwnAirline(req.user.id);
    if (!airline) return res.status(403).json({ message: 'Approved airline account required' });
    const flight = await Flight.findOne({ _id: req.params.id, airlineId: airline._id });
    if (!flight) return res.status(404).json({ message: 'Flight not found' });

    const hasBookings = await Booking.exists({
        flightId: flight._id,
        status: { $in: ['pending', 'confirmed'] }
    });
    const scheduleFields = [
        'departureAirport', 'arrivalAirport', 'departureDate', 'arrivalDate',
        'availableSeats', 'currency', 'status', 'isActive'
    ];
    if (hasBookings && scheduleFields.some(field => field in req.body)) {
        return res.status(409).json({ message: 'Flight schedule and seat capacity cannot change while bookings exist' });
    }

    if (req.body.flightNumber !== undefined) {
        flight.flightNumber = String(req.body.flightNumber).trim().toUpperCase();
        if (!/^[A-Z0-9]{2,8}$/.test(flight.flightNumber)) return res.status(400).json({ message: 'A valid flight number is required' });
    }
    if (req.body.departureAirport !== undefined) {
        flight.departureAirport = String(req.body.departureAirport).trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(flight.departureAirport)) return res.status(400).json({ message: 'A valid departure airport is required' });
    }
    if (req.body.arrivalAirport !== undefined) {
        flight.arrivalAirport = String(req.body.arrivalAirport).trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(flight.arrivalAirport)) return res.status(400).json({ message: 'A valid arrival airport is required' });
    }
    if (flight.departureAirport === flight.arrivalAirport) {
        return res.status(400).json({ message: 'Departure and arrival airports must be different' });
    }
    if (req.body.availableSeats !== undefined) {
        flight.availableSeats = Number(req.body.availableSeats);
        if (!Number.isInteger(flight.availableSeats) || flight.availableSeats < 0) {
            return res.status(400).json({ message: 'Available seats must be zero or greater' });
        }
    }
    if (req.body.price !== undefined) {
        flight.price = Number(req.body.price);
        if (!Number.isFinite(flight.price) || flight.price < 0) return res.status(400).json({ message: 'A valid price is required' });
    }
    if (req.body.currency !== undefined) {
        flight.currency = String(req.body.currency).trim().toUpperCase();
        if (!['EGP', 'USD'].includes(flight.currency)) return res.status(400).json({ message: 'Currency must be EGP or USD' });
    }
    if (req.body.status !== undefined) {
        if (!['scheduled', 'cancelled', 'completed'].includes(req.body.status)) {
            return res.status(400).json({ message: 'A valid flight status is required' });
        }
        flight.status = req.body.status;
    }
    if (req.body.isActive !== undefined) flight.isActive = Boolean(req.body.isActive);
    if (req.body.departureDate) flight.departureDate = new Date(req.body.departureDate);
    if (req.body.arrivalDate) flight.arrivalDate = new Date(req.body.arrivalDate);
    if (Number.isNaN(flight.departureDate.getTime()) || Number.isNaN(flight.arrivalDate.getTime()) || flight.arrivalDate <= flight.departureDate) {
        return res.status(400).json({ message: 'Valid departure and arrival dates are required' });
    }
    try {
        await flight.save();
        res.json({ flight });
    } catch (error) {
        res.status(error.code === 11000 ? 409 : 500).json({
            message: error.code === 11000 ? 'Flight number already exists' : 'Unable to update flight'
        });
    }
};

exports.deleteFlight = async (req, res) => {
    const airline = await getOwnAirline(req.user.id);
    if (!airline) return res.status(403).json({ message: 'Approved airline account required' });
    const flight = await Flight.findOne({ _id: req.params.id, airlineId: airline._id });
    if (!flight) return res.status(404).json({ message: 'Flight not found' });
    const hasBookings = await Booking.exists({
        flightId: flight._id,
        status: { $in: ['pending', 'confirmed'] }
    });
    if (hasBookings) return res.status(409).json({ message: 'Flights with active bookings cannot be deleted' });
    await Flight.deleteOne({ _id: flight._id, airlineId: airline._id });
    res.json({ message: 'Flight deleted' });
};
