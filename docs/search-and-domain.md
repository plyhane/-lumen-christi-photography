# Getting found on Google, and moving to your own domain

A **domain** is a web address you own. The site's is `lumenchristiphotography.com`. Netlify's free address, `lumenchristiphotography.netlify.app`, sends visitors there.

The site's address is **one setting**: Netlify's *primary domain*. Every page, the sitemap (the list of pages for Google) and the business details Google reads use it. Nothing in the code needs to change when the domain arrives.

## A. Tell Google about the site now (about 10 minutes, free)

Google Search Console is Google's free tool that shows whether Google has found your site, and lets you ask it to look.

1. Go to https://search.google.com/search-console and sign in with your Google account.
2. Choose **Add property**, then the **URL prefix** box on the right. Type `https://lumenchristiphotography.com/` and press **Continue**. (If you already added the `netlify.app` address, add this one as well: Google treats them as two sites.)
3. Under **HTML tag**, copy only the code between the quotes after `content=`. It looks like `aB3x…`. This code is not secret.
4. In another tab, open https://app.netlify.com, choose your site, then **Site configuration**, then **Environment variables**, then **Add a variable**, then **Add a single variable**.
5. Key: `GOOGLE_SITE_VERIFICATION`. Value: the code from step 3. Press **Create variable**.
6. Choose **Deploys**, then **Trigger deploy**, then **Deploy site**. Wait until it says **Published** (about a minute).
7. Back in Search Console, press **Verify**.
8. In Search Console, open **Sitemaps** on the left, type `sitemap.xml` and press **Submit**.
9. At the top, paste `https://lumenchristiphotography.com/` into the search box, press Enter, then **Request indexing**.

Google can take a few days to a few weeks to show new pages. That is normal.

## B. When you have your domain (bought at Cloudflare)

Cloudflare keeps the domain's **DNS**: the address book that tells the internet where your website and email live. Netlify keeps the website. You connect the two once.

1. **Buy the domain.** In Cloudflare: **Domain Registration**, then **Register Domains**. Search for the name, then buy it.
2. **Tell Netlify about it.** In Netlify: your site, then **Domain management**, then **Add a domain**. Type the domain (for example `lumenchristiphotography.com`), press **Verify**, then **Add domain**. If Netlify offers to move the DNS to Netlify, say no: keep it at Cloudflare. Netlify then shows the records to add. Leave that page open.
3. **Point the domain at Netlify.** In Cloudflare: your domain, then **DNS**, then **Records**, then **Add record**, once for each record Netlify showed. If Netlify's page shows something different from this list, follow Netlify's page. Usually:
   - Type **CNAME**, name `@` (the bare domain), target `apex-loadbalancer.netlify.com`. This is Netlify's recommended target, and Cloudflare allows a CNAME for the bare domain.
   - Type **CNAME**, name `www`, target `lumenchristiphotography.netlify.app`.
   - For each one, click the orange cloud so it turns **grey ("DNS only")**, then **Save**. Netlify then handles the traffic and the padlock itself; with the orange cloud on, the padlock can fail.
4. **The padlock (HTTPS).** Back in Netlify, **Domain management**, then **HTTPS**, then **Verify DNS configuration**. Netlify sets up the padlock by itself. This can take from a few minutes to a day.
5. **Make it the main address.** Choose `lumenchristiphotography.com` or `www.lumenchristiphotography.com`: both work. (Netlify slightly prefers `www.` when the DNS is outside Netlify.) In **Domain management**, open **Options** next to the one you chose and choose **Set as primary domain**. Netlify then sends visitors from the other one (with or without `www.`) to it by itself. The old `netlify.app` address forwards there too, through a rule the site adds each time it publishes.
6. **Republish.** **Deploys**, then **Trigger deploy**, then **Deploy site**. The pages now use the new address.
7. **Let the upload page reach your photo storage.** In Cloudflare: **R2**, your bucket, **Settings**, **CORS policy**, **Edit**. Make the `AllowedOrigins` line list your main address and the old one, then **Save**:
   `"AllowedOrigins": ["https://lumenchristiphotography.com", "https://lumenchristiphotography.netlify.app"],`
   If you chose `www.` as the main address in step 5, use `"https://www.lumenchristiphotography.com"` instead of the first one. Only the main address needs to be listed, because Netlify sends the other one there. Without this, uploading client photos stops working. The whole policy is in [client-galleries.md](client-galleries.md).
8. **Tell Google.** In Search Console: **Add property**, then the **Domain** box on the left, then type the domain without `https://`. Google shows a line that starts with `google-site-verification=`. In Cloudflare: your domain, **DNS**, **Records**, **Add record**, type **TXT**, name `@`, content that line, **Save**. Back in Search Console press **Verify**, then submit `sitemap.xml` again, as in step A8.
9. You and your clients will need to sign in again once, on the new address.

## C. Business email (Zoho Mail)

Your email, `patrick@lumenchristiphotography.com`, runs on **Zoho Mail Free**: you read and send it in Zoho's website or app. Zoho gives you a few records to add in Cloudflare (your domain, then **DNS**, then **Records**, then **Add record**). Copy each one exactly as Zoho shows it:

1. **TXT** (proves the domain is yours). Add it, then press **Verify** in Zoho.
2. **MX**, usually three of them (where mail for the domain is delivered). Keep the priority numbers Zoho gives.
3. **TXT** for **SPF**, starting `v=spf1` (says Zoho may send your mail). Keep only one `v=spf1` record; if one is already there, add Zoho's part to it rather than adding a second.
4. **TXT** for **DKIM** (a signature that keeps your mail out of spam folders).

Then send a test email to `patrick@lumenchristiphotography.com` from another account, and one back from Zoho.

Do **not** turn on Cloudflare **Email Routing**: it replaces the MX records, and Zoho stops receiving your mail. No code changes either way.

## For developers

- `netlify.toml` runs `scripts/build-site.mjs` before each publish. It replaces the site address in the pages, `robots.txt` and `sitemap.xml`, writes the portfolio photos into the homepage, and adds the Search Console tag when `GOOGLE_SITE_VERIFICATION` is set. It changes files in place: never commit its output.
- The address comes from `SITE_URL` if set, else Netlify's `URL` (the primary domain), else the `netlify.app` address.
- Once that address is not the `netlify.app` one, the build also puts a rule first in `_redirects` that forwards `https://lumenchristiphotography.netlify.app/*` to it (301). Deploy previews have their own addresses and are not affected.
- Business details (JSON-LD in `index.html`) hold only facts that are on the page. Add no services, prices, reviews or street address unless they are real and Patrick agrees.
