const Airline = require('../models/Airline');
const Flight = require('../models/Flight');
const User = require('../models/User');
const { sendEmail, verificationEmailHtml } = require('../services/emailService');

function filePath(req, fieldName) {
    const file = req.files?.[fieldName]?.[0];
    return file?.path ? `/${file.path.replace(/\\/g, '/')}` : undefined;
}

exports.register = async (req, res) => {
    try {
        const { password, confirmPassword, ...data } = req.body;
        if (!password || password.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters' });
        if (password !== confirmPassword) return res.status(400).json({ message: 'Passwords do not match' });

        const iataCode = String(data.iataCode || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{2,3}$/.test(iataCode)) return res.status(400).json({ message: 'A valid IATA code is required' });

        const existing = await User.findOne({ email: String(data.email).trim().toLowerCase() }).catch(() => null);
        if (existing) return res.status(409).json({ message: 'Email already registered' });

        const user = await User.create({
            fullName: data.ownerName,
            username: `${String(data.airlineName).toLowerCase().replace(/[^a-z0-9]+/g, '-')}_${Date.now().toString().slice(-4)}`,
            email: data.email,
            country: data.country || 'Egypt',
            phone: data.phone,
            password,
            role: 'airline',
            isActive: false,
            isEmailVerified: false
        });

        const airline = await Airline.create({
            ...data,
            iataCode,
            icaoCode: String(data.icaoCode || '').trim().toUpperCase(),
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
    try {
        const airline = await Airline.findById(req.params.id);
        if (!airline) return res.status(404).json({ message: 'Airline not found' });
        if (airline.userId) {
            const user = await User.findByIdAndUpdate(
                airline.userId,
                { isActive: true, role: 'airline', isEmailVerified: true },
                { new: true }
            );
            if (!user) {
                return res.status(409).json({ message: 'Airline account not found; the application was not approved.' });
            }
        }
        airline.status = 'approved';
        airline.verified = true;
        airline.rejectionReason = '';
        airline.isActive = true;
        await airline.save();
        try {
            await sendEmail(airline.email, 'Your TravelNow airline application was approved', verificationEmailHtml(airline.airlineName, 'APPROVED'));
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
