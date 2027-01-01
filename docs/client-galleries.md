# Client galleries: how to use them

A client gallery is a private set of photos with its own link and password.
The photos are stored in Cloudflare R2 (a private online folder), not in this website's files.

## Make a gallery
1. Go to https://lumenchristiphotography.com/gallery-admin.html and sign in with your upload password.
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

## When a gallery closes
A gallery closes by itself 30 days after you make it. Your upload page shows "Closes on <date>".
After that, the client link stops working and the client sees "This gallery has closed". The photos stay in storage.
Press "Extend 14 days" to keep it open longer, or to open a closed gallery again.
Closed galleries are marked CLOSED on your upload page. Delete them when you no longer need them, to keep storage cheap.

## Change a password, pause or remove a gallery
"New password" signs out anyone using the old one.
"Pause" closes a gallery without removing it; "Resume" opens it again.
"Delete" removes the gallery and its photos for good. Delete old galleries to keep storage cheap.

## Client reviews
Under their photos, clients see an optional "Leave a review" box. They can leave it empty.
You read the reviews on your upload page, under "Client reviews". Only you can see them; nothing is shown on the website.
Reviews stay there when a gallery closes or is deleted. "Delete review" removes one for good.
Each gallery can hold 5 reviews of up to 1,000 characters each.
The box tells clients that only you can read their review, so ask a client first if you ever want to publish one.

## Limits to know about
- Anyone with both the link and the password can download the photos, and a client can pass them on.
- A photo already downloaded cannot be taken back.
- A download link works on its own for up to 10 minutes, even after you pause a gallery or change its password.
- This is for delivery, not backup. Keep your originals.
- After 5 wrong passwords, that visitor waits 15 minutes. So does your own upload page.
- Each gallery holds up to 30 GB or about 2,000 photos; a photo up to 50 MB; a ZIP up to 4.9 GB.
- One key to the storage both reads and writes. Anyone who gets into your Netlify account can reach every photo, so protect it with two-factor sign-in.
- Preview copies of the website use the same storage and galleries as the live site.

## Settings in Netlify (set up once)
`R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `GALLERY_ADMIN_PASSWORD`, `GALLERY_SECRET`.
Mark the secret ones "Contains secret values", and if Netlify offers "scopes", pick **Functions** only.
Leave Netlify's "sensitive variable policy" on its default (it stops strangers' pull requests from reading your keys).
After changing a setting, the site has to be published again before it takes effect. Never put these in Slack, email or this repository.

## Storage rules in Cloudflare (set up once)
Keep the bucket's public access off. Its "CORS policy" should allow only your own website (uploads, and reading a photo to make a shop preview): its main address and the old `netlify.app` address. If you made `www.lumenchristiphotography.com` the main address, list that instead of `https://lumenchristiphotography.com`.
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
To test a preview copy, add its address to `AllowedOrigins` and remove it afterwards.

## For developers
Code is in `netlify/`. Install with `npm install`, test with `npm test`. Use made-up names and pictures in tests: this repository is public.
