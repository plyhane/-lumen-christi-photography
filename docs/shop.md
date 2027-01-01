# The shop: downloads and prints

- **Digital downloads**: the buyer pays on Stripe's page, then downloads the full-size file from a private link. The link works for a set number of days and downloads (7 days and 5 downloads to start).
- **Prints**: the buyer picks a size and pays, with shipping, on Stripe's page. A **draft** order then appears in Printful. Nothing is printed, and Printful charges you nothing, until you press **Confirm** there.
- **Prints from client galleries**: a signed-in client opens a photo, presses **Order a print**, picks a size and pays. It reaches Printful as a draft in the same way.

Prices come only from what you set on your upload page, never from the buyer's browser. Stripe takes 2.9% + 30¢ per sale in the US. Printful charges its own print and postage cost when you confirm an order.

Until you open the shop (step 7), people can look at it, but cannot buy anything.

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
5. Print sizes: 5 × 7, 8 × 10, 11 × 14 and 16 × 20 inches, each on **Matte** (Printful's Enhanced Matte paper) or **Luster** (Premium Luster photo paper, a soft shine). Your developer has linked each one to its Printful product. You choose which to sell, and the prices, yourself (step 7).

### 6. One more storage setting
The Shop part of your upload page needs one more storage setting: it sends photos so they can never replace another file, and it reads a client-gallery photo to make the small preview. Gallery uploads keep working either way. In Cloudflare: **R2**, your bucket, **Settings**, **CORS policy**, **Edit**. Replace the whole policy with this, then **Save**:
```json
[
  {
    "AllowedOrigins": ["https://lumenchristiphotography.com", "https://lumenchristiphotography.netlify.app"],
    "AllowedMethods": ["PUT", "GET"],
    "AllowedHeaders": ["content-type", "if-none-match"],
    "MaxAgeSeconds": 3600
  }
]
```
This still lets only your own website use the storage, and every file still needs a short private link from the website.

### 7. Choose what to sell, and the prices
Everything is on your upload page, `https://lumenchristiphotography.com/gallery-admin.html`, under **Shop**. Sign in with your upload password, as for galleries.

- **A photo from your computer**: under **Sell a photo from your computer**, choose the file and press **Continue**.
- **A photo from a client gallery**: under **Sell a photo from a client gallery**, choose the gallery, press **Show its photos**, then **Sell this photo** under the one you want. The page asks you to confirm. If a person is in the photo, you need their written permission (a model release) before you sell it.

Then type a **title** and a short **description** (read aloud to people who cannot see the photo). Tick **Sell as a download** and type its price, and tick each **print size** you want with its price. Prices are in dollars, like `25.00`, between $1 and $5,000. Sizes the photo is too small to print sharply cannot be ticked. Press **Save**.

The page makes the small preview for the shop by itself. Only that preview is public. The full photo goes only to someone who paid, through a private link.

- **Change a photo or its prices**: press **Edit** next to it. When a price changes, the page shows the old and the new price and asks you to confirm.
- **Stop selling**: the photo leaves the shop at once. Buyers who already paid can still download it, so the full file is kept for 44 days and then deleted by itself.
- **Prints for client galleries**: under **Prints that clients can order from their gallery**, tick the sizes clients may order and their prices, and type the shipping per order.
- **Open the shop**: press **Open the shop** when everything is ready. Until then, people can look at the shop, but cannot buy. **Close the shop** stops all sales, including prints from client galleries.

Every change is saved with the time, the old and the new values, so your developer can undo a mistake.

## When an order comes in
- **Download**: nothing to do. Stripe emails you about the sale.
- **Print**: Stripe emails you about the sale. In Printful, open **Orders**, check the draft and press **Confirm**. Printful prints it and posts it to the buyer.

A buyer who has lost their download page can send you their Stripe receipt; your developer can find the order.

## For developers
- **What is for sale** lives in private R2 `_private/shop/catalog.json` ({version, open, printShipping, galleryPrints, items[], retired[]}), checked by `checkCatalog` (`netlify/lib/catalog.mjs`) on every read and save. `saveCatalog` writes only against the ETag it read (`writeIf`) and keeps the whole before/after in `_private/shop/history/<version>-<time>.json`. To undo a mistake, copy an older `before` back as `catalog.json`.
- **Developer settings** stay in `content/shop.json`: download days and times, and `printSizes` (id, label, `inches` [short, long], `printfulVariant`). A size is sold only with a Printful number; a photo gets a size only at 150 pixels per inch or more. One entry per size and paper: Matte = Printful product 1 (Enhanced Matte Paper Poster (in)), Luster = product 171 (Premium Luster Photo Paper Poster (in)). The ids `8x10`, `11x14`, `16x20` are Matte and must not be renamed: saved prices are keyed by id, and a price under an unknown id makes the stored catalog fail its check. Check a variant with `GET https://api.printful.com/products/variant/<id>` (public, no token).
- **Owner actions** are in `netlify/lib/shop-admin.mjs`, called from `admin.mjs` after the owner session, `x-csrf` and same-origin checks: `GET shop`, `GET shop-photos?gallery=`, `POST shop-upload`, `shop-from-gallery` (separately checked gallery code + `safeName(photo)` + exact key, then an R2 CopyObject), `shop-preview`, `shop-add`, `shop-update`, `shop-settings`, `shop-remove`, `shop-open`. Ids are 12 random characters from the server. Upload links carry `if-none-match: *`, so they cannot replace a file. `shop-add` reads the first bytes (`images.mjs`): the original's type must match its name, and the preview must be a JPEG of 2000 px or less, 1 MB or less, with no APP1/APP13 (Exif, XMP, IPTC). A price change without a matching `confirmPrices` gets a 409 listing old and new.
- **Public**: `GET /api/shop/catalog` (allowed fields only, never file keys or the source), and `GET /api/shop/preview/:id` (302 to a 10-minute signed link, `no-store`, catalog ids only; a link already given out works up to 10 minutes after Stop selling). Checkout, gallery prints, the order page and the webhook are as before, but take prices from one reading of the catalog.
- **Tidying** runs on each save: originals of photos off sale are deleted after `KEEP_DAYS` (44: up to 30 download days plus late payments), and uploads never added after a day. Nothing in the catalog is touched.
- Functions: `shop-checkout` (`/api/shop/checkout`), `gallery-print` (`/api/gallery/print`), `shop-order` (`/api/shop/order`: GET shows the order, POST counts a download and gives a 10-minute link), `stripe-webhook` (`/api/shop/stripe-webhook`), `shop-catalog`, `shop-preview`.
- Stripe is called without a package, with `Stripe-Version: 2024-06-20`. The webhook reads the session back from Stripe instead of trusting the event body.
- Storage: `_private/shop-downloads/<id>` counts downloads; `_private/orders/<id>` makes sure each print goes to Printful once. `<id>` is a SHA-256 of the Stripe checkout id, and neither holds names or addresses (Stripe keeps those).
- Printful file links are signed R2 links that last 7 days, the longest R2 allows.
- When the shop opens, remove the `noindex` line in `shop.html` and add `/shop` to the sitemap.
