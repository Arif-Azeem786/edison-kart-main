import { createBrowserRouter } from 'react-router-dom'
import { lazy, Suspense } from 'react'
import MainLayout from './components/layout/MainLayout'
import AdminLayout from './components/layout/AdminLayout'
import DeliveryLayout from './components/layout/DeliveryLayout'
import ProtectedRoute from './components/auth/ProtectedRoute'
import LoadingScreen from './components/ui/loading-screen'
import DeliveryRoute from './components/pages/delivery/DeliveryRoute'
import CompletedOrders from './components/pages/delivery/CompletedOrders'

// Lazy load pages for better performance
const FAQ = lazy(() => import('./components/pages/FAQ'))
const Home = lazy(() => import('./components/pages/Home'))
const ProductListing = lazy(() => import('./components/pages/ProductListing'))
const ProductDetails = lazy(() => import('./components/product/ProductDetails'))
const Cart = lazy(() => import('./components/pages/Cart'))
const PaymentStatus = lazy(() => import('./components/pages/PaymentStatus'))


const OrderHistory = lazy(() => import('./components/pages/OrderHistory'))
const Login = lazy(() => import('./components/pages/Login'))
const Register = lazy(() => import('./components/pages/Register'))
const VerifyOTP = lazy(() => import('./components/pages/VerifyOTP'))
const About = lazy(() => import('./components/pages/About'))
const Contact = lazy(() => import('./components/pages/Contact'))
const Wishlist = lazy(() => import('./components/pages/Wishlist'))
import Terms from './components/pages/Terms'
import Privacy from './components/pages/Privacy'
import Profile from './components/pages/Profile'
import ForgotPassword from './components/pages/ForgotPassword'
import ResetPassword from './components/pages/ResetPassword'
import NotFound from './components/pages/404'
import Checkout from './components/pages/Checkout'
const OrderDetailsPage = lazy(() => import('./components/pages/OrderDetails'))
// Admin pages
const AdminDashboard = lazy(() => import('./components/pages/admin/Dashboard'))
const AdminProducts = lazy(() => import('./components/pages/admin/Products'))
const AdminCategories = lazy(() => import('./components/pages/admin/Categories'))
const AdminOrders = lazy(() => import('./components/pages/admin/Orders'))
const AdminUsers = lazy(() => import('./components/pages/admin/Users'))
const AdminContactSubmissions = lazy(() => import('./components/pages/admin/ContactSubmissions'))

// Delivery pages
const DeliveryDashboard = lazy(() => import('./components/pages/delivery/Dashboard'))
const DeliveryOrders = lazy(() => import('./components/pages/delivery/AssignedOrders'))

const withSuspense = (Component) => (
    <Suspense fallback={<LoadingScreen />}>
        <Component />
    </Suspense>
)

export const router = createBrowserRouter([
    {
        path: '/',
        element: <MainLayout />,
        children: [
            { index: true, element: withSuspense(Home) },
            { path: 'products', element: withSuspense(ProductListing) },
            { path: 'products/:slug', element: withSuspense(ProductDetails) },
            { path: 'product/:id', element: withSuspense(ProductDetails) },
            { path: 'cart', element: withSuspense(Cart) },
            { path: 'about', element: withSuspense(About) },
            { path: 'contact', element: withSuspense(Contact) },
            { path: 'faq', element: withSuspense(FAQ) },
            { path: 'terms', element: withSuspense(Terms) },
            { path: 'privacy', element: withSuspense(Privacy) },
            { path: 'login', element: withSuspense(Login) },
            { path: 'register', element: withSuspense(Register) },
            { path: 'verify-otp', element: withSuspense(VerifyOTP) },
            { path: 'forgot-password', element: withSuspense(ForgotPassword) },
            { path: 'reset-password/:token', element: withSuspense(ResetPassword) },
            {
                path: 'profile',
                element: <ProtectedRoute>{withSuspense(Profile)}</ProtectedRoute>
            },
            {
                path: 'checkout',
                element: (
                    <ProtectedRoute>
                        {withSuspense(Checkout)}
                    </ProtectedRoute>
                )
            },

            {
                path: 'orders',
                element: (
                    <ProtectedRoute>
                        {withSuspense(OrderHistory)}
                    </ProtectedRoute>
                )
            },

            {
                path: 'orders/:orderId',
                element: (
                    <ProtectedRoute>
                        {withSuspense(OrderDetailsPage)}
                    </ProtectedRoute>
                )
            },

            {
                path: 'payment-status',
                element: (
                    <ProtectedRoute>
                        {withSuspense(PaymentStatus)}
                    </ProtectedRoute>
                )
            },
            { path: 'wishlist', element: (
                <ProtectedRoute>
                    {withSuspense(Wishlist)}
                </ProtectedRoute>
            ) },
            // Catch-all 404 route - MUST BE LAST
            { path: '*', element: withSuspense(NotFound) }
        ],
    },
    {
        path: '/admin',
        element: (
            <ProtectedRoute requiredRole="ADMIN">
                <AdminLayout />
            </ProtectedRoute>
        ),
        children: [
            { index: true, element: withSuspense(AdminDashboard) },
            { path: 'products', element: withSuspense(AdminProducts) },
            { path: 'categories', element: withSuspense(AdminCategories) },
            { path: 'orders', element: withSuspense(AdminOrders) },
            { path: 'users', element: withSuspense(AdminUsers) },
            { path: 'contact', element: withSuspense(AdminContactSubmissions) },
        ],
    },
    {
        path: '/delivery',
        element: (
            <ProtectedRoute requiredRole="DELIVERY">
                <DeliveryLayout />
            </ProtectedRoute>
        ),
        children: [
            { index: true, element: withSuspense(DeliveryDashboard) },
            { path: 'orders', element: withSuspense(DeliveryOrders) },
            { path: 'route', element: withSuspense(DeliveryRoute) },
            { path: 'completed', element: withSuspense(CompletedOrders) },
        ],
    },
])