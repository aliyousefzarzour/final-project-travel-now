const mongoose = require('mongoose');

const flightSchema = new mongoose.Schema({
    airlineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Airline', required: true, index: true },
    flightNumber: { type: String, required: true, uppercase: true, trim: true },
    departureAirport: { type: String, required: true, uppercase: true, trim: true },
    arrivalAirport: { type: String, required: true, uppercase: true, trim: true },
    departureDate: { type: Date, required: true },
    arrivalDate: { type: Date, required: true },
    availableSeats: { type: Number, required: true, min: 0 },
    price: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'EGP' },
    status: { type: String, enum: ['scheduled', 'cancelled', 'completed'], default: 'scheduled' },
    isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('Flight', flightSchema);
