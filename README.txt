LUMEN CHRISTI PHOTOGRAPHY — WEBSITE VERSION 3

Included:
- Existing portfolio website and Bookings Coming Soon page.
- Four additional photographs added to Architecture & Places.
- Galleries now read from content/galleries.json.
- A Portfolio Manager at /admin/ for adding, removing, and editing gallery photos.

IMPORTANT: The portfolio manager is not activated just by uploading this ZIP to a static host.
It uses Decap CMS with Netlify Identity and Git Gateway. To enable secure sign-in and uploads:

1. Put the extracted website files in a GitHub repository (the default branch should be named main).
2. Create a free Netlify account and choose Add new site > Import an existing project.
3. Connect the GitHub repository and deploy the site.
4. In Netlify, open Site configuration > Identity and enable Identity.
5. Under Identity registration, choose Invite only (recommended), then invite your own email.
6. Under Identity > Services, enable Git Gateway.
7. Open /admin/ on your published website and sign in using the invitation.
8. Use “Photography Galleries” to add, edit, reorder, or remove images in Nature, Architecture, or Details.
9. Click Publish. The website will update after Netlify deploys the saved changes.

The CMS uploads new image files into images/uploads and updates content/galleries.json.
Do not share admin invitations or sign-in credentials. Do not enable public registration.

Cost note:
The website code and the Netlify/GitHub starter workflow can be used on free tiers, subject to each provider's current limits and terms. A custom domain is optional and normally costs extra. The admin feature requires the GitHub + Netlify setup above; it cannot securely authenticate users or save public-site changes from a ZIP opened locally.
