const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const Airline = require('../models/Airline');
const Flight = require('../models/Flight');
const airlineController = require('../controllers/airlineController');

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

test('approved airline listing only selects public fields', async () => {
    const originalFind = Airline.find;
    let query;
    let response;
    Airline.find = filter => {
        query = {
            filter,
            fields: '',
            select(fields) {
                this.fields = fields;
                return this;
            },
            sort() {
                return Promise.resolve([]);
            }
        };
        return query;
    };

    try {
        await airlineController.getApproved({}, {
            json(payload) {
                response = payload;
            }
        });
        assert.deepEqual(query.filter, { status: 'approved', isActive: true });
        assert.equal(query.fields, 'airlineName iataCode icaoCode');
        assert.deepEqual(response, { airlines: [] });
    } finally {
        Airline.find = originalFind;
    }
});
