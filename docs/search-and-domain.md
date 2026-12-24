# Getting found on Google, and moving to your own domain

A **domain** is a web address you own, like `lumenchristiphotography.com`. Today the site uses Netlify's free address, `lumenchristiphotography.netlify.app`.

The site's address is **one setting**: Netlify's *primary domain*. Every page, the sitemap (the list of pages for Google) and the business details Google reads use it. Nothing in the code needs to change when the domain arrives.

## A. Tell Google about the site now (about 10 minutes, free)

Google Search Console is Google's free tool that shows whether Google has found your site, and lets you ask it to look.

1. Go to https://search.google.com/search-console and sign in with your Google account.
2. Choose **Add property**, then the **URL prefix** box on the right. Type `https://lumenchristiphotography.netlify.app/` and press **Continue**.
3. Under **HTML tag**, copy only the code between the quotes after `content=`. It looks like `aB3x…`. This code is not secret.
4. In another tab, open https://app.netlify.com, choose your site, then **Site configuration**, then **Environment variables**, then **Add a variable**, then **Add a single variable**.
5. Key: `GOOGLE_SITE_VERIFICATION`. Value: the code from step 3. Press **Create variable**.
6. Choose **Deploys**, then **Trigger deploy**, then **Deploy site**. Wait until it says **Published** (about a minute).
7. Back in Search Console, press **Verify**.
8. In Search Console, open **Sitemaps** on the left, type `sitemap.xml` and press **Submit**.
9. At the top, paste `https://lumenchristiphotography.netlify.app/` into the search box, press Enter, then **Request indexing**.

Google can take a few days to a few weeks to show new pages. That is normal.

## B. When you have your domain

1. **Buy the domain.** Netlify can sell it to you (**Domain management**, then **Add a domain**), or you can buy it from a domain company and connect it.
2. **Connect it.** In Netlify: your site, then **Domain management**, then **Add a domain**. Type the domain, press **Verify**, then **Add domain**, and follow the steps Netlify shows. Netlify sets up the padlock (HTTPS) by itself.
3. **Make it the main address.** In **Domain management**, open the menu (**Options**) next to the new domain and choose **Set as primary domain**. Netlify then sends visitors from the old address to the new one.
4. **Republish.** **Deploys**, then **Trigger deploy**, then **Deploy site**. The pages now use the new address.
5. **Let the upload page reach your photo storage.** In Cloudflare: **R2**, your bucket, **Settings**, **CORS policy**, **Edit**. Add your new address (for example `"https://lumenchristiphotography.com"`) to the `AllowedOrigins` list, next to the old one, and **Save**. Without this, uploading client photos stops working. See [client-galleries.md](client-galleries.md).
6. **Tell Google.** In Search Console, **Add property**, then the **Domain** box on the left, and type the domain without `https://`. Google shows a line that starts with `google-site-verification=`. Add it as a **TXT record** where your domain is managed (in Netlify: **Domains**, your domain, **Add new record**, type **TXT**, name `@`, value that line). Press **Verify**, then submit `sitemap.xml` again, as in step A8.
7. Clients and you will need to sign in again once, on the new address.

## C. Business email

A business email (like `hello@yourdomain.com`) comes from an email company such as Google Workspace or Zoho Mail, not from the website. They give you a few **records** to add where the domain is managed (in Netlify: **Domains**, your domain, **Add new record**). No code changes.

## For developers

- `netlify.toml` runs `scripts/build-site.mjs` before each publish. It replaces the site address in the pages, `robots.txt` and `sitemap.xml`, writes the portfolio photos into the homepage, and adds the Search Console tag when `GOOGLE_SITE_VERIFICATION` is set. It changes files in place: never commit its output.
- The address comes from `SITE_URL` if set, else Netlify's `URL` (the primary domain), else the `netlify.app` address.
- Once that address is not the `netlify.app` one, the build also puts a rule first in `_redirects` that forwards `https://lumenchristiphotography.netlify.app/*` to it (301). Deploy previews have their own addresses and are not affected.
- Business details (JSON-LD in `index.html`) hold only facts that are on the page. Add no services, prices, reviews or street address unless they are real and Patrick agrees.
