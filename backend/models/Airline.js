const mongoose = require('mongoose');

const airlineSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    airlineName: { type: String, required: true, trim: true },
    ownerName: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, required: true },
    whatsapp: { type: String, required: true },
    address: { type: String, required: true },
    country: { type: String, default: 'Egypt' },
    iataCode: { type: String, required: true, unique: true, uppercase: true, trim: true, minlength: 2, maxlength: 3 },
    icaoCode: { type: String, uppercase: true, trim: true, maxlength: 4 },
    commercialReg: { type: String, required: true },
    civilAviationLicense: { type: String, required: true },
    taxCard: { type: String, required: true },
    website: String,
    description: { type: String, required: true },
    logo: String,
    documents: {
        commercial: String,
        civilAviation: String,
        tax: String,
        ownerId: String
    },
    status: { type: String, enum: ['pending', 'approved', 'rejected', 'blocked'], default: 'pending' },
    rejectionReason: { type: String, default: '' },
    verified: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('Airline', airlineSchema);
