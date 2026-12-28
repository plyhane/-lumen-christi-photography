// Starts a payment on Stripe's own page. The buyer comes back to shop-order.html.
import { createSession } from './stripe.mjs';

// shipping: in cents, for a print (which also asks for the address); left out for a download.
export async function startCheckout(req, context, { name, amount, metadata, shipping, back }) {
  const origin = new URL(req.url).origin;
  const session = await createSession(context, {
    mode: 'payment',
    line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: amount, product_data: { name } } }],
    success_url: `${origin}/shop-order.html?order={CHECKOUT_SESSION_ID}`,
    cancel_url: back ? `${origin}${back}` : `${origin}/shop.html`,
    metadata,
    payment_intent_data: { metadata },
    ...(Number.isInteger(shipping) && {
      shipping_address_collection: { allowed_countries: ['US'] },
      shipping_options: [{ shipping_rate_data: { type: 'fixed_amount', display_name: 'Standard shipping', fixed_amount: { amount: shipping, currency: 'usd' } } }],
    }),
  });
  return session.url;
}
