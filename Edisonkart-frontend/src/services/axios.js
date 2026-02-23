import axios from 'axios';
import { toast } from '../components/ui/use-toast';

const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api',
    withCredentials: true, // if using cookies
});

// Request interceptor to add auth token and set Content-Type dynamically
api.interceptors.request.use(
    (config) => {
        const { method, url, params, data } = config;
        // console.log('[API Request] ' + (method?.toUpperCase() || '') + ' ' + (url || ''), params || '', data || '');

        // Set Content-Type dynamically: let browser handle FormData (multipart boundary),
        // otherwise default to JSON
        if (data instanceof FormData) {
            delete config.headers['Content-Type']; // let browser set multipart/form-data with boundary
        } else if (!config.headers['Content-Type']) {
            config.headers['Content-Type'] = 'application/json';
        }

        const token = localStorage.getItem('auth-storage') // get from store
            ? JSON.parse(localStorage.getItem('auth-storage')).state.token
            : null;
        if (token) {
            config.headers.Authorization = 'Bearer ' + token;
        }
        return config;
    },
    (error) => {
        // console.error('[API Request Error]', error);
        toast({
            variant: "destructive",
            title: "Request Error",
            description: "Failed to send request. Please checks your connection."
        });
        return Promise.reject(error);
    }
);

// Response interceptor for error handling
api.interceptors.response.use(
    (response) => {
        // console.log('[API Response] ' + (response.config.method.toUpperCase() || '') + ' ' + (response.config.url || ''), response.data);
        return response.data;
    },
    (error) => {
        // console.error('[API Error] ' + (error.config?.method?.toUpperCase() || '') + ' ' + (error.config?.url || ''), error.response?.data || error.message);
        
        const errorMessage = error.response?.data?.message || error.message || "An unexpected error occurred";

        if (error.response?.status === 401) {
            // Don't redirect if the 401 came from an auth endpoint (e.g. wrong password)
            // or if the user is already on the login page
            const requestUrl = error.config?.url || '';
            const isAuthRequest = requestUrl.includes('/auth/');
            const isOnLoginPage = window.location.pathname === '/login';

            if (!isAuthRequest && !isOnLoginPage) {
                window.location.href = '/login';
            }
        } else {
            // Show toast for other errors
            toast({
                variant: "destructive",
                title: "Error",
                description: errorMessage
            });
            // console.error(errorMessage); // Fallback logging
        }

        return Promise.reject(error.response?.data || error.message);
    }
);

export default api;