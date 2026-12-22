// =================== BOOKING MODEL ===================
const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    offerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Offer' },
    attractionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Attraction' },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company' },

    type: { type: String, enum: ['offer', 'attraction', 'proposal'], required: true },
    title: { type: String, required: true },
    travelers: { type: Number, default: 1 },
    travelDate: Date,
    proposalPostId: { type: mongoose.Schema.Types.ObjectId, ref: 'Post' },
    proposalId: { type: mongoose.Schema.Types.ObjectId },

    amount: { type: Number, required: true },
    currency: { type: String, default: 'EGP' },
    status: { type: String, enum: ['pending', 'confirmed', 'cancelled', 'completed'], default: 'pending' },
    paymentId: { type: String, default: null },

    contactInfo: {
        name: String,
        email: String,
        phone: String
    },
    reminderSentAt: { type: Date, default: null }
}, { timestamps: true });

bookingSchema.index(
    { userId: 1, type: 1, offerId: 1, attractionId: 1, travelDate: 1 },
    { unique: true, partialFilterExpression: { status: { $ne: 'cancelled' } } }
);

module.exports = mongoose.model('Booking', bookingSchema);
