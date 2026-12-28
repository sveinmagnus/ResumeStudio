# Resume Studio — running it at a web host

This guide is for putting Resume Studio on a **commercial web host**: a hosting
account with Node.js support (cPanel, Plesk, DirectAdmin) or a container
platform (Fly.io, Render, Railway, a VPS with Docker). It uses the
**web-host package**, a ready-to-upload zip with nothing to install on the
server.

If you run your own Linux server and want systemd, a reverse proxy you
configure yourself and off-box backups, read [DEPLOYING.md](./DEPLOYING.md)
instead. It describes the same server in more depth, and everything it says
about accounts, roles, mail and recovery applies here too.

---

## 1. What you get

Every release publishes two ways to run the same server:

| | What | Where |
|---|---|---|
| **Upload package** | `resume-studio-webhost.zip` (+ `.sha256`, `.sha256.sig`) | The release's assets on GitHub |
| **Container image** | `ghcr.io/sveinmagnus/resumestudio:<version>` and `:latest` | GitHub container registry |

The zip unpacks to one folder:

```
resume-studio/
  app.js             ← the loader: starts the version named in current.json
  current.json       ← which version runs
  versions/<version>/
    server.js        ← the whole server in one file (no npm install needed)
    dist/            ← the web app
  public/            ← deliberately empty; the document root, if your host asks for one
  package.json       ← start command and the Node version it needs
  .env.example       ← the settings below, as a file you can copy to .env
  WEBHOSTING.md      ← this guide
  README.txt, LICENSE, THIRD-PARTY-LICENSES.md, THIRD-PARTY-NOTICES.txt, PRIVACY.md
```

To build either yourself from a checkout:

```
npm ci
npm run build:webhost          # → release-dist/resume-studio-webhost.zip
docker build -t resume-studio .
```

---

## 2. What the host must offer

Check all of these before you buy or configure anything. The first two decide
most cases.

| Requirement | Why |
|---|---|
| **Node.js 24 or newer** | The database is Node's built-in SQLite, which older versions keep behind a flag. On Node 20 or 22 the app stops at startup. Many shared hosts still top out at 20 or 22, so check the version list in their Node.js panel. |
| **A long-running Node process** | The app is a server that keeps running. Hosting that only runs PHP, static sites, or serverless functions (Vercel, Netlify, Cloudflare Workers) cannot run it. |
| **Persistent, writable disk outside the web root** | Every CV lives in one SQLite file. It must survive restarts and redeploys. On container platforms that means a mounted volume. Never put it on a network or synced drive. |
| **One instance** | Do not scale it out to several machines or containers: the database is a single file on one disk. Several processes on the same machine (what Passenger may do under load) are safe. |
| **HTTPS for your domain** | Without it, passwords and the sign-in cookie travel unencrypted. The cookie is marked Secure only when the site is reached over HTTPS. Every panel offers free Let's Encrypt certificates. |
| Memory: about 256 MB | More helps with large CVs and PDF export. |
| Disk: 100 MB plus your data | The database grows mostly with profile photos. |
| Outbound internet: optional | Only for the features you configure: AI assist, machine translation, email, and the "is there a newer version" check. |

**Works:** cPanel hosts with "Setup Node.js App" (CloudLinux / Passenger),
Plesk with the Node.js extension, DirectAdmin with Node.js / Passenger, any VPS,
and container platforms that offer a persistent volume (Fly.io, Render with a
disk, Railway with a volume).

**Does not work:** PHP-only web hosting, static hosting, serverless function
platforms, any host offering only Node 22 or older, and free container tiers with
no persistent disk (every restart would start an empty instance).

---

## 3. Two settings to decide first

| Variable | What to put in it |
|---|---|
| `RESUME_BOOTSTRAP_CODE` | A random value of at least 20 letters and digits, for example from a password manager. You use it once to create the owner account. |
| `RESUME_APP_BASE_URL` | The site's public address, e.g. `https://cv.example.com`. Invitation and password-reset links are built from it. |

**Why the code matters.** A new instance has no accounts. The web-host build
starts **locked**: until the owner account exists, the whole API refuses every
request, and the only thing anyone can do is create that first account, which
needs the code. Without the code, whoever found your URL first would become the
owner of every CV on it. The code works only while there are no accounts. Once
the owner exists, remove the variable.

(If you leave `RESUME_BOOTSTRAP_CODE` unset, the server makes up a code at
startup and writes it to its log. That works too, but many shared hosts make
the log hard to find, and a host running several processes would give each
process a different code.)

---

## 4. Shared hosting with a Node.js panel

### cPanel ("Setup Node.js App")

1. **Upload.** In **File Manager**, upload `resume-studio-webhost.zip` to your
   home folder (not into `public_html`) and **Extract** it. You now have a
   `resume-studio` folder in your home folder.
2. **Create the app.** Open **Setup Node.js App** → **Create Application**:
   - **Node.js version:** 24 or newer.
   - **Application mode:** Production.
   - **Application root:** `resume-studio`
   - **Application URL:** the domain or subdomain to serve it on.
   - **Application startup file:** `app.js`
3. **Environment variables.** On the same page, add `RESUME_BOOTSTRAP_CODE` and
   `RESUME_APP_BASE_URL` (section 3). Click **Save**, then **Restart**.
   You do not need **Run NPM Install**: there are no packages to install.
4. **HTTPS.** Under **SSL/TLS Status** (AutoSSL) or **Let's Encrypt**, issue a
   certificate for the domain. Then use **Domains** → **Force HTTPS Redirect**.
5. **Create the owner.** Open the site. You get the setup form: enter the code,
   choose a username and a password. **Save the ten recovery codes** it shows you
   somewhere other than this server. They are your way back in if you forget
   the password.
6. **Remove `RESUME_BOOTSTRAP_CODE`** from the app's environment variables and
   restart the app.

The app's log is `stderr.log` in the `resume-studio` folder (on some hosts it is
under **Metrics** → **Errors**). Passenger stops an idle app and starts it again
on the next visit, so the first page after a quiet spell takes a few seconds.

### Plesk (Node.js extension)

1. **Upload.** In **Files**, upload the zip to the domain's folder, outside
   `httpdocs`, and extract it.
2. **Websites & Domains** → your domain → **Node.js**:
   - **Node.js version:** 24 or newer.
   - **Application root:** the extracted `resume-studio` folder.
   - **Document root:** `resume-studio/public`. Not a version's `dist` folder:
     if the web server serves those files itself, the pages go out without the
     app's security headers.
   - **Application mode:** production.
   - **Application startup file:** `app.js`
3. **Custom environment variables:** add `RESUME_BOOTSTRAP_CODE` and
   `RESUME_APP_BASE_URL`. **Enable Node.js**, then **Restart App**. You can skip
   **NPM install**.
4. **HTTPS:** **SSL/TLS Certificates** → install a free Let's Encrypt
   certificate and tick **Redirect from HTTP to HTTPS**.
5. Create the owner and remove the code, as in cPanel steps 5–6.

### DirectAdmin and other Passenger hosts

The same four facts apply in any panel: application root = the `resume-studio`
folder, startup file = `app.js`, Node 24 or newer, and the two environment
variables. If the panel asks for a public or document folder, give it
`resume-studio/public`.

### Without a panel's environment-variable form

Copy `.env.example` to `.env` in the `resume-studio` folder and fill it in.
Variables set in the panel win over `.env`. Keep `.env` out of any public
folder: it holds the bootstrap code and, later, any mail password.

---

## 5. Container platforms and Docker

The image listens on port **3001** and keeps everything in **`/data`**. Mount a
persistent volume there, or every redeploy starts an empty instance. Run
exactly **one** instance.

### Plain Docker (a VPS)

```
CODE=$(openssl rand -hex 16); echo "Owner code: $CODE"
docker volume create resume-studio-data
docker run -d --name resume-studio --restart unless-stopped \
  -p 127.0.0.1:3001:3001 \
  -v resume-studio-data:/data \
  -e RESUME_BOOTSTRAP_CODE="$CODE" \
  -e RESUME_APP_BASE_URL=https://cv.example.com \
  ghcr.io/sveinmagnus/resumestudio:latest
```

Put a reverse proxy with HTTPS in front (Caddy or nginx, DEPLOYING.md §5). The
image trusts one proxy hop by default (`RESUME_TRUST_PROXY=1`). If you
**publish port 3001 straight to the internet with no proxy**, add
`-e RESUME_TRUST_PROXY=` (empty). Otherwise a client could forge its own address
to the rate limiter.

### Fly.io

```
fly launch --image ghcr.io/sveinmagnus/resumestudio:latest --no-deploy
fly volumes create resume_studio_data --size 1
fly secrets set RESUME_BOOTSTRAP_CODE=… RESUME_APP_BASE_URL=https://<app>.fly.dev
```

In `fly.toml`, set `internal_port = 3001` and mount the volume:

```toml
[mounts]
  source = "resume_studio_data"
  destination = "/data"
```

Then `fly deploy`, and keep the app at one machine (`fly scale count 1`).

### Render

New **Web Service** → **Existing image** (`ghcr.io/sveinmagnus/resumestudio:latest`)
or build from the repository's `Dockerfile`. Add a **Disk** mounted at `/data`
(this needs a paid instance type), set the two environment variables, and leave
the instance count at 1. Render provides HTTPS.

### Railway

Deploy from the image or the repository, add a **Volume** mounted at `/data`,
set the two variables, and generate a domain. Railway provides HTTPS.

### On every container platform

After the first deploy, open the site, create the owner with the code, save the
recovery codes, then remove `RESUME_BOOTSTRAP_CODE` and redeploy.

> **Pulling the image.** A newly published package on GitHub's registry can be
> private. If a pull is refused, the repository owner makes it public once, under
> the package's **Package settings** → **Change visibility**. Or build the image
> yourself from the `Dockerfile`.

---

## 6. Settings this build sets for you

The web-host package fills in these settings unless your panel, the container
or `.env` sets them. Precedence: the panel or container environment, then
`.env`, then these defaults.

| Variable | Default here | Meaning |
|---|---|---|
| `NODE_ENV` | `production` | Required: serves the web app. (Cookies are marked Secure whenever a request arrives over HTTPS; that follows the connection and `RESUME_TRUST_PROXY`, not this variable.) |
| `RESUME_DATA_DIR` | `~/resume-studio-data` (image: `/data`) | The database (`resume.db`) and the settings an owner saves in the app. Outside the app folder, so uploading a new version never touches it. |
| `RESUME_DB_PATH` | `<RESUME_DATA_DIR>/resume.db` | The exact database file, if you want it somewhere else. |
| `RESUME_TRUST_PROXY` | `1` | Trust one proxy in front of the app, which every host has. Set it empty only when nothing sits between the internet and the app. |
| `RESUME_REQUIRE_ACCOUNTS` | `1` | Locked until the owner exists (section 3). |
| `RESUME_CLIENT_DIR` | `<app folder>/versions/<version>/dist` | Where the web app is. Each version folder carries its own; leave this unset. |
| `PORT` | set by the host (image: `3001`) | Passenger and Plesk set it themselves. |

Two more that only matter for updates (section 8):

| Variable | Default | Meaning |
|---|---|---|
| `RESUME_SELF_UPDATE` | unset | Set to `1` on your own server once a service manager restarts the app when it exits (systemd `Restart=on-failure`, for instance). Passenger and pm2 are recognised without it. |
| `RESUME_NO_UPDATE` | unset | Set to `1` to turn installing from the app off. Checking still works. |

Everything else (mail, AI assist, translation, rate limits) is the same as on
any server: [DEPLOYING.md §14](./DEPLOYING.md#14-configuration-reference) lists
it all, and §9 covers email, which you will want for self-service password
resets. Mail is set with the `MAIL_*` and `SMTP_*` variables; the app has no
settings screen for it yet.

---

## 7. Backups

Use both of these:

- **From the app:** **Settings** → **Backup** → **Export all resumes**
  downloads a zip with one file per CV plus the shared registry. Importing it
  restores CVs in place rather than duplicating them.
- **The data folder:** copy `resume-studio-data` (or the `/data` volume) while
  the app is **stopped**. A copy of a running database can be inconsistent,
  because recent changes may still sit in the `resume.db-wal` file beside it.
  Most hosts' own account backups include the home folder; check that yours
  does.

---

## 8. Upgrading

### From the app

Signed in as the owner, open **Settings** → **Version**:

- **Check for updates**, then **Install v…**, installs the new version and
  restarts the app. Anyone editing is reconnected after a few seconds, and
  nothing waiting to be saved is lost.
- **Install new versions automatically** (off until you tick it) checks once a
  day and installs what it finds, once nobody has saved anything for ten
  minutes.
- **Go back to v…** returns to the version that ran before, if the new one
  gives you trouble.

What an install does, in order:

1. Downloads the release's `resume-studio-webhost.zip` from GitHub and checks
   it against its checksum, which must carry the Resume Studio release
   signature. A download that fails either check is thrown away.
2. Unpacks it into its own folder, `versions/<new version>/`, beside the one
   that is running.
3. Copies the database to `resume-studio-data/backups/` (the last three are kept).
4. Switches to the new version and restarts the app.

If the new version fails to start (three starts, or five minutes, without
coming up), `app.js` goes back to the previous version by itself, and
Settings → Version says what happened. It does not try that version again
automatically.

This works when:

- **The host restarts the app.** cPanel, Plesk and DirectAdmin (Passenger) do,
  and so does pm2. On your own server with systemd, set `RESUME_SELF_UPDATE=1`
  and `Restart=on-failure`: the app exits with code 75 to be restarted.
- **The app can write to its own folder.** On a hosting account it normally can,
  because the app runs as you.
- **It is not a container.** An image is replaced, not patched (see below).

If one of these is missing, Settings → Version says which, and you upload new
versions by hand.

**1.2.15 and earlier cannot update themselves:** upload the first release after
1.2.15 by hand once (below). From then on the app can install later versions
itself.

### By hand

**Upload package:** stop the app, upload the new zip, extract it over the
`resume-studio` folder (replace the files), and start the app again. Your data
is in `resume-studio-data`, not in the app folder, so it is untouched. Back up
first (section 7): a newer version may update stored CVs in a way an older one
cannot read back. The uploaded `current.json` makes the uploaded version the
one that runs; older version folders are cleared away by the app afterwards.

**Container:** pull and redeploy the new tag; the volume carries the data.
**Check for updates** in Settings → Version tells you when there is one.

---

## 9. Troubleshooting

| Symptom | Likely cause |
|---|---|
| The site shows an error page and the log mentions `node:sqlite` or `ERR_UNKNOWN_BUILTIN_MODULE` | Node older than 24. Pick 24 or newer in the panel. |
| "Cannot find module" in the log | The startup file is not `app.js`, or the application root is not the folder holding it. |
| "That code is not valid" | The code variable has not reached the app (restart it after saving), or the value is shorter than 20 letters and digits, in which case the log says it was ignored. |
| Every redeploy shows the setup form again | No persistent volume at `/data` (containers), or `RESUME_DATA_DIR` points somewhere temporary. |
| Pages load but look unstyled, or the browser console reports blocked content | The web server is serving a version's `dist` folder itself. Point the document root at `public` (Plesk) and remove any custom static-file rule. |
| Invitation or reset links don't open | `RESUME_APP_BASE_URL` is unset or wrong. |
| Settings → Version says "Nothing here would start the app again" | The app could not tell that a host or service manager restarts it. See section 8, or update by hand. |
| An update was installed and Settings → Version says it "did not start" | `app.js` went back to the previous version. The new one's error is in the app's log. Report it, and update by hand once a fixed release is out. |
| Forgot the owner password and lost the recovery codes | DEPLOYING.md §8 lists every way back in. Its last one, `npm run recover`, belongs to a server run from source: this package and the container image do not include it. See the note below the table. |

**`npm run recover` and this package.** The command is `scripts/recover.mjs` in
the source repository. It opens the database that `RESUME_DB_PATH` names, lists
the accounts, and mints a one-time reset link for one of them, printed against
`RESUME_APP_BASE_URL`. So the route for a web-host install is a source checkout
of the version you run, somewhere with shell access to the live database file
(`resume-studio-data/resume.db`, or `/data/resume.db` in a container), with
both variables set in the shell, since the script does not read `.env`. The
link is a row written into that database, so it has to be the file the app
uses, not a copy. This follows from the script and the path rules; it has not
been rehearsed against a web-host install, so take a backup first (section 7).
