# Lumen Christi Photography: website

Live site: https://lumenchristiphotography.netlify.app. Netlify publishes it from the `main` branch of this repository.

## What is here

| File | What it is |
|---|---|
| `index.html` | The portfolio page |
| `bookings.html` | "Bookings coming soon" page |
| `content/galleries.json` | The photo lists for the galleries |
| `images/`, `images/uploads/` | Photos and logo. Photos added in the photo manager go to `images/uploads/` |
| `admin/` | The photo manager, at `/admin/` |

To add or change photos, see [docs/adding-photos.md](docs/adding-photos.md).

To get found on Google or move to your own domain, see [docs/search-and-domain.md](docs/search-and-domain.md). Before each publish, Netlify runs `scripts/build-site.mjs` (set in `netlify.toml`), which fills in the site address, the homepage photos and the sitemap.

The shop (downloads and prints through Stripe and Printful) and how to set it up: [docs/shop.md](docs/shop.md).

## How publishing works

The photo manager is [Decap CMS](https://decapcms.org) using its **GitHub** sign-in (`admin/config.yml`). Each person signs in with their own GitHub account and needs write access to this repository.

**Publishing there changes the live site.** It saves straight to `main`, with no draft or review step, and Netlify then publishes it.

Other changes (page design, code) should go on a branch with a pull request, so they can be checked on Netlify's preview before they are accepted.

Anyone can open `/admin/`, but only someone with write access to the repository can save.

## Setting up sign-in (only if it stops working, or the site moves)

`admin/config.yml` names no sign-in server, so Decap uses Netlify's.

1. In GitHub, create an OAuth app (Settings, Developer settings, OAuth Apps) with the callback URL `https://api.netlify.com/auth/done`.
2. In Netlify, open the site's configuration, find the OAuth section under Access & security, and install the GitHub provider with that app's client ID and secret.
3. In the GitHub repository, give each editor write access (Settings, Collaborators).

Never put the client secret or any password in this repository.

**Netlify Identity and Git Gateway are not used.** `admin/index.html` still loads the Netlify Identity script, which the current setup does not need.
