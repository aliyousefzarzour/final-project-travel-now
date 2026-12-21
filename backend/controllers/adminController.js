// =================== ADMIN CONTROLLER ===================
const User = require('../models/User');
const Company = require('../models/Company');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const Review = require('../models/Review');
const Feedback = require('../models/Feedback');
const Offer = require('../models/Offer');
const Attraction = require('../models/Attraction');
const Post = require('../models/Post');

function normalizeDestination(value) {
    return String(value || '')
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

const GOVERNORATE_ALIASES = new Map([
    ['cairo', 'Cairo'],
    ['القاهرة', 'Cairo'],
    ['giza', 'Giza'],
    ['الجيزة', 'Giza'],
    ['alexandria', 'Alexandria'],
    ['الإسكندرية', 'Alexandria'],
    ['اسكندرية', 'Alexandria'],
    ['luxor', 'Luxor'],
    ['الأقصر', 'Luxor'],
    ['الاقصر', 'Luxor'],
    ['aswan', 'Aswan'],
    ['أسوان', 'Aswan'],
    ['sohag', 'Sohag'],
    ['سوهاج', 'Sohag'],
    ['red sea', 'Red Sea'],
    ['البحر الأحمر', 'Red Sea'],
    ['south sinai', 'South Sinai'],
    ['جنوب سيناء', 'South Sinai'],
    ['north sinai', 'North Sinai'],
    ['شمال سيناء', 'North Sinai'],
    ['matruh', 'Matruh'],
    ['matrouh', 'Matruh'],
    ['مطروح', 'Matruh'],
    ['fayoum', 'Fayoum'],
    ['faiyum', 'Fayoum'],
    ['الفيوم', 'Fayoum'],
    ['new valley', 'New Valley'],
    ['الوادي الجديد', 'New Valley'],
    ['ismailia', 'Ismailia'],
    ['الإسماعيلية', 'Ismailia'],
    ['minya', 'Minya'],
    ['المنيا', 'Minya'],
    ['port said', 'Port Said'],
    ['بورسعيد', 'Port Said'],
    ['beni suef', 'Beni Suef'],
    ['بني سويف', 'Beni Suef'],
    ['assiut', 'Assiut'],
    ['أسيوط', 'Assiut'],
    ['qena', 'Qena'],
    ['قنا', 'Qena'],
    ['damietta', 'Damietta'],
    ['دمياط', 'Damietta'],
    ['suez', 'Suez'],
    ['السويس', 'Suez'],
    ['beheira', 'Beheira'],
    ['البحيرة', 'Beheira'],
    ['gharbia', 'Gharbia'],
    ['الغربية', 'Gharbia'],
    ['dakahlia', 'Dakahlia'],
    ['الدقهلية', 'Dakahlia'],
    ['menoufia', 'Menoufia'],
    ['المنوفية', 'Menoufia'],
    ['kafr el sheikh', 'Kafr El Sheikh'],
    ['كفر الشيخ', 'Kafr El Sheikh'],
    ['sharqia', 'Sharqia'],
    ['الشرقية', 'Sharqia']
].map(([alias, label]) => [normalizeDestination(alias), label]));

const DESTINATION_ALIASES = new Map([
    ['aaaaa', 'Pyramids of Giza'],
    ['pyramids giza', 'Pyramids of Giza'],
    ['pyramids of giza', 'Pyramids of Giza'],
    ['mohamed ali', 'Mosque of Muhammad Ali, Cairo'],
    ['muhammad ali', 'Mosque of Muhammad Ali, Cairo'],
    ['mosque of muhammad ali', 'Mosque of Muhammad Ali, Cairo'],
    ['hurghada', 'Hurghada'],
    ['الغردقة', 'Hurghada'],
    ['marsa alam', 'Marsa Alam'],
    ['مرسى علم', 'Marsa Alam'],
    ['sharm el sheikh', 'Sharm El Sheikh'],
    ['شرم الشيخ', 'Sharm El Sheikh'],
    ['dahab', 'Dahab'],
    ['دهب', 'Dahab'],
    ['taba', 'Taba'],
    ['طابا', 'Taba'],
    ['abu simbel', 'Abu Simbel'],
    ['أبو سمبل', 'Abu Simbel'],
    ['el gouna', 'El Gouna'],
    ['الجونة', 'El Gouna'],
    ['siwa oasis', 'Siwa Oasis'],
    ['واحة سيوة', 'Siwa Oasis']
].map(([alias, label]) => [normalizeDestination(alias), label]));

function resolveDestinationLabel(value, attractionNames) {
    const normalized = normalizeDestination(value);
    if (!normalized) return 'Unknown destination';
    return DESTINATION_ALIASES.get(normalized)
        || GOVERNORATE_ALIASES.get(normalized)
        || attractionNames.get(normalized)
        || String(value).trim().replace(/\s+/g, ' ');
}

function getAnalyticsPeriod(now) {
    const currentMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const trendStart = new Date(Date.UTC(
        currentMonthStart.getUTCFullYear(),
        currentMonthStart.getUTCMonth() - 11,
        1
    ));
    const months = Array.from({ length: 12 }, (_, index) => {
        const date = new Date(Date.UTC(trendStart.getUTCFullYear(), trendStart.getUTCMonth() + index, 1));
        const year = date.getUTCFullYear();
        const month = date.getUTCMonth();
        return {
            key: `${year}-${String(month + 1).padStart(2, '0')}`,
            label: `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month]} ${String(year).slice(-2)}`
        };
    });
    return { months, trendStart };
}

async function getAnalyticsSummaryData() {
    const [
        totalUsers, totalCompanies, pendingCompanyApplications, totalBookings,
        totalPayments, totalReviews, totalFeedback
    ] = await Promise.all([
        User.countDocuments(),
        Company.countDocuments(),
        Company.countDocuments({ status: 'pending' }),
        Booking.countDocuments(),
        Payment.aggregate([
            { $match: { status: 'succeeded' } },
            { $group: { _id: null, total: { $sum: '$amount' } } }
        ]),
        Review.countDocuments(),
        Feedback.countDocuments()
    ]);

    return {
        totalUsers,
        totalCompanies,
        pendingCompanyApplications,
        totalBookings,
        revenue: totalPayments[0]?.total || 0,
        totalReviews,
        totalFeedback
    };
}

async function getAnalyticsChartsData() {
    const { months, trendStart } = getAnalyticsPeriod(new Date());
    const [monthlyBookings, destinationBookings, knownAttractions] = await Promise.all([
        Booking.aggregate([
            { $match: { createdAt: { $gte: trendStart } } },
            {
                $group: {
                    _id: {
                        $dateToString: {
                            format: '%Y-%m',
                            date: '$createdAt',
                            timezone: 'UTC'
                        }
                    },
                    bookings: { $sum: 1 }
                }
            }
        ]),
        Booking.aggregate([
            {
                $lookup: {
                    from: Offer.collection.name,
                    localField: 'offerId',
                    foreignField: '_id',
                    as: 'offer'
                }
            },
            {
                $lookup: {
                    from: Attraction.collection.name,
                    localField: 'attractionId',
                    foreignField: '_id',
                    as: 'attraction'
                }
            },
            {
                $lookup: {
                    from: Post.collection.name,
                    localField: 'proposalPostId',
                    foreignField: '_id',
                    as: 'post'
                }
            },
            {
                $project: {
                    destination: {
                        $switch: {
                            branches: [
                                {
                                    case: { $eq: ['$type', 'offer'] },
                                    then: { $arrayElemAt: ['$offer.destination', 0] }
                                },
                                {
                                    case: { $eq: ['$type', 'attraction'] },
                                    then: {
                                        $ifNull: [
                                            { $arrayElemAt: ['$attraction.name', 0] },
                                            { $arrayElemAt: ['$attraction.governorate', 0] }
                                        ]
                                    }
                                },
                                {
                                    case: { $eq: ['$type', 'proposal'] },
                                    then: { $arrayElemAt: ['$post.destination', 0] }
                                }
                            ],
                            default: null
                        }
                    }
                }
            },
            { $group: { _id: '$destination', bookings: { $sum: 1 } } },
            { $sort: { bookings: -1, _id: 1 } }
        ]),
        Attraction.find({ isActive: true }).select('name governorate').lean()
    ]);

    const monthlyBookingCounts = new Map(monthlyBookings.map(item => [item._id, item.bookings]));
    const attractionNames = new Map();
    for (const attraction of knownAttractions) {
        const name = normalizeDestination(attraction.name);
        if (name) attractionNames.set(name, attraction.name);
    }

    const destinationCounts = new Map();
    for (const item of destinationBookings) {
        const destination = resolveDestinationLabel(item._id, attractionNames);
        const bookingCount = Number(item.bookings) || 0;
        destinationCounts.set(destination, (destinationCounts.get(destination) || 0) + bookingCount);
    }
    const topDestinations = [...destinationCounts.entries()]
        .map(([label, value]) => ({ label, value }))
        .sort((left, right) => right.value - left.value || left.label.localeCompare(right.label));

    return {
        bookingsTrend: {
            labels: months.map(month => month.label),
            values: months.map(month => monthlyBookingCounts.get(month.key) || 0)
        },
        topDestinations
    };
}

function respondWithAnalyticsError(res, error) {
    res.status(500).json({ message: 'Unable to load analytics', error: error.message });
}

exports.getAnalyticsSummary = async (req, res) => {
    try {
        res.json({ analytics: await getAnalyticsSummaryData() });
    } catch (err) {
        respondWithAnalyticsError(res, err);
    }
};

exports.getAnalyticsCharts = async (req, res) => {
    try {
        res.json({ analytics: await getAnalyticsChartsData() });
    } catch (err) {
        respondWithAnalyticsError(res, err);
    }
};

exports.getAnalytics = async (req, res) => {
    try {
        const [summary, charts] = await Promise.all([
            getAnalyticsSummaryData(),
            getAnalyticsChartsData()
        ]);
        res.json({ analytics: { ...summary, ...charts } });
    } catch (err) {
        respondWithAnalyticsError(res, err);
    }
};

// Get all users
exports.getAllUsers = async (req, res) => {
    try {
        const users = await User.find().select('-password').sort('-createdAt').catch(() => []);
        res.json({ users });
    } catch (err) {
        res.status(500).json({ message: 'Server error' });
    }
};

// Ban/Unban user
exports.toggleBanUser = async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: 'User not found' });
        user.isBanned = !user.isBanned;
        await user.save();
        res.json({ message: user.isBanned ? 'User banned' : 'User unbanned', user });
    } catch (err) {
        res.status(500).json({ message: 'Server error' });
    }
};

// Get all bookings (admin view)
exports.getAllBookings = async (req, res) => {
    try {
        const bookings = await Booking.find()
            .populate('userId', 'fullName email phone')
            .populate('offerId', 'title type destination')
            .populate('attractionId', 'name category governorate')
            .populate('companyId', 'companyName email phone')
            .sort('-createdAt')
            .catch(() => []);
        res.json({ bookings });
    } catch (err) {
        res.status(500).json({ message: 'Server error', error: err.message });
    }
};

// Send custom notification to a user (admin)
exports.sendNotification = async (req, res) => {
    try {
        const { title, message } = req.body;
        const { userId } = req.params;
        if (!title || !message) return res.status(400).json({ message: 'Title and message required' });

        const { send } = require('./notificationController');
        await send(userId, 'admin', title, message, null);

        res.json({ message: 'Notification sent' });
    } catch (err) {
        res.status(500).json({ message: 'Server error', error: err.message });
    }
};

// Get all payments (admin view)
exports.getAllPayments = async (req, res) => {
    try {
        const payments = await Payment.find()
            .populate('userId', 'fullName email phone')
            .populate({
                path: 'bookingId',
                select: 'title amount travelDate companyId',
                populate: { path: 'companyId', select: 'companyName email phone' }
            })
            .sort('-createdAt')
            .catch(() => []);
        res.json({ payments });
    } catch (err) {
        res.status(500).json({ message: 'Server error', error: err.message });
    }
};
