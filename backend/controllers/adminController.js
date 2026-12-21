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

// Analytics dashboard
exports.getAnalytics = async (req, res) => {
    try {
        const now = new Date();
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

        const [
            totalUsers, totalCompanies, totalBookings,
            totalPayments, totalReviews, totalFeedback, monthlyBookings, destinationBookings
        ] = await Promise.all([
            User.countDocuments(),
            Company.countDocuments(),
            Booking.countDocuments(),
            Payment.aggregate([
                { $match: { status: 'succeeded' } },
                { $group: { _id: null, total: { $sum: '$amount' } } }
            ]),
            Review.countDocuments(),
            Feedback.countDocuments(),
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
                                        then: { $ifNull: [{ $arrayElemAt: ['$offer.destination', 0] }, '$title'] }
                                    },
                                    {
                                        case: { $eq: ['$type', 'attraction'] },
                                        then: {
                                            $ifNull: [
                                                { $arrayElemAt: ['$attraction.name', 0] },
                                                { $ifNull: [{ $arrayElemAt: ['$attraction.governorate', 0] }, '$title'] }
                                            ]
                                        }
                                    },
                                    {
                                        case: { $eq: ['$type', 'proposal'] },
                                        then: { $ifNull: [{ $arrayElemAt: ['$post.destination', 0] }, '$title'] }
                                    }
                                ],
                                default: '$title'
                            }
                        }
                    }
                },
                { $match: { destination: { $type: 'string', $ne: '' } } },
                { $group: { _id: '$destination', bookings: { $sum: 1 } } },
                { $sort: { bookings: -1, _id: 1 } },
                { $limit: 5 }
            ])
        ]);

        const revenue = totalPayments[0]?.total || 0;
        const monthlyBookingCounts = new Map(monthlyBookings.map(item => [item._id, item.bookings]));

        res.json({
            analytics: {
                totalUsers,
                totalCompanies,
                totalBookings,
                revenue,
                totalReviews,
                totalFeedback,
                bookingsTrend: {
                    labels: months.map(month => month.label),
                    values: months.map(month => monthlyBookingCounts.get(month.key) || 0)
                },
                topDestinations: destinationBookings.map(item => ({
                    label: item._id,
                    value: item.bookings
                }))
            }
        });
    } catch (err) {
        res.status(500).json({ message: 'Unable to load analytics', error: err.message });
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
