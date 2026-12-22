const mongoose = require('mongoose');

const pendingAirlineRegistrationSchema = new mongoose.Schema({
    email: { type: String, required: true, lowercase: true, trim: true, unique: true },
    registrationId: { type: String, required: true },
    passwordHash: { type: String, required: true, select: false },
    codeHash: { type: String, required: true, select: false },
    airlineName: { type: String, required: true, trim: true },
    ownerName: { type: String, required: true, trim: true },
    phone: { type: String, required: true },
    whatsapp: { type: String, required: true },
    address: { type: String, required: true },
    country: { type: String, default: 'Egypt' },
    iataCode: { type: String, required: true, uppercase: true },
    icaoCode: { type: String, uppercase: true },
    commercialReg: { type: String, required: true },
    civilAviationLicense: { type: String, required: true },
    taxCard: { type: String, required: true },
    website: String,
    description: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    nextResendAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    delivered: { type: Boolean, default: false }
}, { timestamps: true });

pendingAirlineRegistrationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('PendingAirlineRegistration', pendingAirlineRegistrationSchema);
