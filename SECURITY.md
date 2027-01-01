# Security policy

Iris runs with access to your games and accounts. Some parts deserve special care:

- the admin helper `iris-elevate.exe` (installs and removes games with admin rights);
- the phone server (PhoneLink), which listens on your local network;
- stored sign-ins (Steam, Spotify, Discord, TorBox), encrypted with Electron's `safeStorage`;
- the Iris browser and the isolated scrapers of the Altstore.

## Reporting a vulnerability

**Please do not report security problems in public issues or on Discord.**

Use GitHub's private reporting instead: open the repository's **Security** tab and choose **Report a vulnerability**. Only the maintainers can see the report.

Please include:

- what an attacker could do, and under which conditions (for example "someone on the same Wi-Fi can …");
- the steps to reproduce it;
- the Iris version or commit.

You will get an answer as soon as possible. Once a fix is released, the report can be published, with credit to you if you like.

## Supported versions

Only the latest release and the current `main` branch get security fixes.
