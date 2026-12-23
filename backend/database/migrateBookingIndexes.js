const Booking = require('../models/Booking');

async function migrateBookingIndexes() {
    await Booking.init();
    const indexes = await Booking.collection.indexes();
    const legacyIndex = indexes.find(index =>
        index.unique &&
        index.key.userId === 1 &&
        index.key.type === 1 &&
        index.key.offerId === 1 &&
        index.key.attractionId === 1 &&
        index.key.travelDate === 1 &&
        !Object.prototype.hasOwnProperty.call(index.key, 'flightId')
    );

    if (legacyIndex) {
        await Booking.collection.dropIndex(legacyIndex.name);
    }
}

module.exports = migrateBookingIndexes;
