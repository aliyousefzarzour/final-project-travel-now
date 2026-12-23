const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const connectDB = require('../database/connection');
const migrationPath = require.resolve('../database/migrateBookingIndexes');
require(migrationPath);

test('keeps MongoDB connected when the booking index migration fails', async t => {
    const originalUri = process.env.MONGODB_URI;
    const originalConnect = mongoose.connect;
    const originalDisconnect = mongoose.disconnect;
    const migration = require.cache[migrationPath];
    const originalMigration = migration.exports;
    let disconnectCalls = 0;

    process.env.MONGODB_URI = 'mongodb://mongo.example/travelnow';
    mongoose.connect = async () => mongoose;
    mongoose.disconnect = async () => { disconnectCalls += 1; };
    migration.exports = async () => {
        throw new Error('simulated migration failure');
    };

    t.after(() => {
        if (originalUri === undefined) {
            delete process.env.MONGODB_URI;
        } else {
            process.env.MONGODB_URI = originalUri;
        }
        mongoose.connect = originalConnect;
        mongoose.disconnect = originalDisconnect;
        migration.exports = originalMigration;
    });

    assert.equal(await connectDB(), true);
    assert.equal(disconnectCalls, 0);
});
