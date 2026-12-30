# Sales Suite for a team, on AWS

Sales Suite runs on your own server. People install nothing: they open it in the browser of a PC or Mac (not a phone) and sign in with a password and an authenticator app. All in one office? [Office guide](TEAM-GUIDE-OFFICE.md).

**You need** an [AWS account](https://aws.amazon.com/) **on the Paid plan** ([a Free one](https://console.aws.amazon.com/billing/home?#/freetier/upgrade) ends after six months or sooner, with your data) and a server with **2 GB of memory and 60 GB of disk**: $12 a month, plus about $1 for daily copies ([prices](https://aws.amazon.com/lightsail/pricing/), read December 28, 2026), also while stopped. **You need no web address of your own**: its number works, with a real certificate.

1. [Lightsail console](https://lightsail.aws.amazon.com/), **Create instance**: a location near you, **Linux/Unix**, **OS Only**, **Ubuntu 24.04 LTS**.
2. **Add launch script**: paste the whole text of [`aws/team-launch.sh`](aws/team-launch.sh). Not New York time? Change `TIME_ZONE` in it.
3. SSH key: **Create custom key**, name it, **Generate key pair**. Keep the file safe.
4. Choose the plan above (with public IPv4), **Create instance**. Open it, tab **Snapshots**: automatic snapshots on. A server made from one needs step 5 again.
5. Tab **Networking**: attach a static IP (**Create static IP**). Switch **IPv6 networking** off. Under **IPv4 Firewall** leave HTTP as it is; **Add rule**, **HTTPS**, **Create**. Edit the SSH rule: **Restrict to IP address**, your own (again when it changes); **Allow Lightsail browser SSH/RDP** stays on. **Never open anything else.**
6. Wait about 10 minutes. Choose **Connect using SSH** and paste `sudo sales-suite claim-code`. Open the address it shows and type the code there as **Claim code**: you become the first admin.
7. Under **Settings**, **People**, **Add a Person**, and send each person their invitation. The team's time zone and currency are under **General**. After 30 minutes without a click people are signed out.
8. If you want a **name**: in Lightsail, **Domains & DNS**, **Register domain** (a .com is about [$16 a year](https://aws.amazon.com/route53/pricing/)). In its DNS zone add an **A record**: `crm`, your static IP. Then on the server: `sudo sales-suite address crm.example.com`

**Later, on the server** (**Connect using SSH**):
- `sudo sales-suite update` once a month brings the newest version, or goes back if that doesn't start.
- `sudo sales-suite backup` makes a backup now; one is made every day (**Settings**, **Server** has the hour), and 14 stay. `sudo sales-suite restore` puts one back and keeps the state before for 14 days. Everybody then has the password, authenticator app and role of that day, and an admin signs in first (of several, it asks which). `sudo sales-suite status` says whether all is well. `sudo sales-suite reset-admin` helps an only admin who lost password or phone.

**On your computer** (Command Prompt; on a Mac Terminal, first once `chmod 600 <key file>`):
- Copy the newest backup: `scp -i <key file> ubuntu@<address>:/var/backups/sales-suite/latest.zip .`
- Move here: in the program you leave, **File**, **Back up…**, then `scp -i <key file> <backup file> ubuntu@<address>:move.zip`, and on the server `sudo sales-suite restore move.zip`. It replaces all data and ends invitations and AI keys. If you were alone, repeat step 6. At the end: `sudo rm move.zip`
- Move back: make a backup on the server, copy it, and choose it under **File**, **Restore…**.

**Your AI** may do what you may, with a key from **Settings**, **AI connection**, **Make a Key**. Claude Desktop with [this file](https://github.com/lindenaaron1/sales-suite/releases/latest/download/sales-suite.mcpb) asks for `https://<address>` and the key. Others: see that page.

**Stop paying:** first make a backup and copy it. Then delete the server (its records and backups go too), its static IP, and snapshots made by hand. A backup holds all your customers' data: keep it safe. Not yet tried at AWS itself.
