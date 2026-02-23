import { load } from '@cashfreepayments/cashfree-js';

let cashfree;

export const initializeCashfree = async (mode = 'sandbox') => {
    cashfree = await load({
        mode: mode // or 'production'
    });
};

export const doPayment = async (paymentSessionId) => {
    if (!cashfree) {
        await initializeCashfree('sandbox'); // Default to sandbox if not initialized
    }
    
    return cashfree.checkout({
        paymentSessionId,
        redirectTarget: '_self' // or '_blank'
    });
};
