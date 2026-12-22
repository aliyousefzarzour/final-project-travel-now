const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const Airline = require('../models/Airline');
const Flight = require('../models/Flight');

test('user model includes airline role', () => {
    const roleValues = User.schema.path('role').enumValues;
    assert.ok(roleValues.includes('airline'));
});

test('airline model requires IATA and application status', () => {
    const iata = new Airline({ iataCode: 'ms', airlineName: 'EgyptAir', ownerName: 'Owner', email: 'airline@example.com', phone: '123', whatsapp: '123', address: 'Cairo', commercialReg: 'A', civilAviationLicense: 'B', taxCard: 'C', description: 'Egypt airline' });
    assert.equal(iata.iataCode, 'MS');
    assert.equal(iata.status, 'pending');
});

test('flight model stores schedule and seat capacity', () => {
    const flight = new Flight({
        airlineId: '507f1f77bcf86cd799439011',
        flightNumber: 'ms123',
        departureAirport: 'cai',
        arrivalAirport: 'dxb',
        departureDate: '2026-12-25T10:00:00Z',
        arrivalDate: '2026-12-25T13:00:00Z',
        availableSeats: 120,
        price: 3500
    });
    assert.equal(flight.flightNumber, 'MS123');
    assert.equal(flight.departureAirport, 'CAI');
    assert.equal(flight.arrivalAirport, 'DXB');
});
