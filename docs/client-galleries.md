# Client galleries: how to use them

A client gallery is a private set of photos with its own link and password.
The photos are stored in Cloudflare R2 (a private online folder), not in this website's files.

## Make a gallery
1. Go to https://lumenchristiphotography.netlify.app/gallery-admin.html and sign in with your upload password.
2. Under "New client gallery", type the client's name, press "Suggest a password" (or type one, at least 10 characters) and press "Create gallery".
3. Write the password down now. It is stored scrambled and cannot be shown again.

## Add photos
1. Choose the gallery, then choose the photos (JPEG, PNG or WebP).
2. For a "download all" button, also choose one ZIP file containing the same photos. A new ZIP replaces the old one.
3. Press "Upload" and keep the page open until it says "Upload finished".
4. A photo with the same file name replaces the earlier one. If some fail, choose just those and upload again.

## Share it
Press "Copy link" and send the link to your client. Send the password in a separate message.
Clients can also use "Client Galleries" in the site menu and type the gallery code (the end of the link) and password.

## Change a password or remove a gallery
"New password" signs out anyone using the old one. Download links already open keep working for up to an hour.
"Delete" removes the gallery and its photos for good. Delete old galleries to keep storage cheap.

## Good to know
- Anyone with both the link and the password can download the photos.
- This is for delivery, not backup. Keep your originals.
- Never put a password or key in Slack, email or this repository.

## Settings in Netlify (set up once)
`R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `GALLERY_ADMIN_PASSWORD`, `GALLERY_SECRET`.
After changing one, the site has to be published again before it takes effect.
The storage bucket also needs a "CORS policy" that lists the website's address. If the site gets a new address, add it there.

## For developers
Code is in `netlify/`. Tests: `node --test netlify/tests/*.test.mjs`.
