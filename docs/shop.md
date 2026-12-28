# The shop: downloads and prints

- **Digital downloads**: the buyer pays on Stripe's page, then downloads the full-size file from a private link. The link works for a set number of days and downloads (7 days and 5 downloads to start).
- **Prints**: the buyer picks a size and pays, with shipping, on Stripe's page. A **draft** order then appears in Printful. Nothing is printed, and Printful charges you nothing, until you press **Confirm** there.
- **Prints from client galleries**: a signed-in client opens a photo, presses **Order a print**, picks a size and pays. It reaches Printful as a draft in the same way.

Prices come only from your price list, never from the buyer's browser. Stripe takes 2.9% + 30¢ per sale in the US. Printful charges its own print and postage cost when you confirm an order.

Until the shop is switched on (step 7), the shop shows sample photos and nothing can be bought.

## Setting it up (once)

A **key** is a long password that lets the website use your Stripe or Printful account. Keys go **only into Netlify**: never into Slack, email or this repository.

### 1. Stripe account
Go to https://stripe.com, press **Start now**, and follow the steps (business details and the bank account for your payouts).

### 2. Stripe keys
Stripe has a **test mode** for practice payments with pretend cards. Previews of the website use test mode; only the live site takes real money.

1. In Stripe, turn on **Test mode** (top right). Open **Developers**, then **API keys**, then **Create restricted key**. Name it `Website`. Next to **Checkout Sessions**, choose **Write**, and leave the rest as **None**. Press **Create key** and copy it. It starts with `rk_test_`.
2. Turn **Test mode** off and do the same again. This key starts with `rk_live_`.
3. In Netlify, open your site, then **Site configuration**, then **Environment variables**, then **Add a variable**, then **Add a single variable**.
   - Key: `STRIPE_SECRET_KEY`. Tick **Contains secret values**.
   - Choose **Different value for each deploy context**. For **Production**, paste the `rk_live_` key. For **Deploy Previews** and **Branch deploys**, paste the `rk_test_` key.
   - Press **Create variable**.

The website refuses a live key anywhere except the live site, as a second safety net.

### 3. Stripe tells the website about each payment
1. In Stripe (test mode off): **Developers**, then **Webhooks**, then **Add endpoint**.
2. Endpoint URL: `https://lumenchristiphotography.com/api/shop/stripe-webhook`. Use your **main** address exactly (with `www.` if that is your main one). Stripe does not follow Netlify's forwarding from other addresses, so any other address would lose the payment messages.
3. Press **Select events** and tick `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Press **Add endpoint**.
4. Under **Signing secret**, press **Reveal** and copy it. It starts with `whsec_`.
5. In Netlify, add a variable as in step 2.3: key `STRIPE_WEBHOOK_SECRET`, **Contains secret values** ticked, **Different value for each deploy context**, and this value for **Production**.
6. **For practice payments on a preview:** turn **Test mode** on and do steps 1 to 4 again, with the preview address your developer gives you, ending in `/api/shop/stripe-webhook`. Paste that `whsec_` value into the same Netlify variable for **Deploy Previews** and **Branch deploys**. When testing is over, you can delete the test endpoint in Stripe.

Netlify uses new or changed variables from the next publish on, so your developer republishes the preview after you add them.

### 4. Receipts for buyers
In Stripe: **Settings**, then **Customer emails**, then turn on **Successful payments**.

### 5. Printful
1. Make an account at https://www.printful.com and add a payment card (Printful charges it when you confirm an order).
2. **Stores**, then **Add store**, then choose **Manual order platform / API**, and give it a name.
3. Go to https://developers.printful.com, sign in, open **Your tokens**, then **Create token**. Choose that store, allow **Orders**, and copy the token.
4. In Netlify, add a variable as in step 2.3: key `PRINTFUL_API_TOKEN`, **Contains secret values** ticked, the token. One value for all deploy contexts is fine.

Printful has no practice mode. A practice order from a preview arrives in Printful as a **draft**: delete it there, and never press **Confirm** on it.
5. Tell Bob which print papers and sizes you want. Your developer links each size to its Printful product.

### 6. Your full-size photos for sale
In Cloudflare: **R2**, your bucket, **Objects**, then **Upload**. Put each full-size file in a folder named `shop`. The file name must match the shop list, for example `shop/evening-light.jpg`.

### 7. Your shop list and prices
In the photo manager (`/admin/`), open **Shop**. Add your photos, prices and print sizes. Prices are in cents: `2500` is $25.00. Use a smaller copy for the preview picture, because everyone can see it. When everything is ready, tick **Shop is open** and press **Publish**.

## When an order comes in
- **Download**: nothing to do. Stripe emails you about the sale.
- **Print**: Stripe emails you about the sale. In Printful, open **Orders**, check the draft and press **Confirm**. Printful prints it and posts it to the buyer.

A buyer who has lost their download page can send you their Stripe receipt; your developer can find the order.

## For developers
- Functions: `shop-checkout` (`/api/shop/checkout`), `gallery-print` (`/api/gallery/print`), `shop-order` (`/api/shop/order`: GET shows the order, POST counts a download and gives a 10-minute link), `stripe-webhook` (`/api/shop/stripe-webhook`). Shared code in `netlify/lib/shop.mjs`, `stripe.mjs`, `printful.mjs` and `checkout.mjs`.
- Stripe is called without a package, with `Stripe-Version: 2024-06-20`. The webhook reads the session back from Stripe instead of trusting the event body.
- Storage: `_private/shop-downloads/<id>` counts downloads; `_private/orders/<id>` makes sure each print goes to Printful once. `<id>` is a SHA-256 of the Stripe checkout id, and neither holds names or addresses (Stripe keeps those).
- Printful file links are signed R2 links that last 7 days, the longest R2 allows.
- When the shop opens, remove the `noindex` line in `shop.html` and add `/shop` to the sitemap.
