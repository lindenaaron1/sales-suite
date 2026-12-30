# Run Sales Suite on AWS

Not needed when Sales Suite is on your own computer. Here it runs on a small server that you reach through a safe connection. It has no sign-in: **never open port 4620, 80 or 443 to the internet.**

**You need** an [AWS account](https://aws.amazon.com/) **on the Paid plan** ([a Free one](https://console.aws.amazon.com/billing/home?#/freetier/upgrade) ends after six months or sooner, and your data with it), and a server with **2 GB of memory and 60 GB of disk**: $12 a month, plus about $1 for daily snapshots ([prices](https://aws.amazon.com/lightsail/pricing/), read December 28, 2026), also while it is stopped.

1. Open [Lightsail](https://lightsail.aws.amazon.com/), **Create instance**: a location near you, **Linux/Unix**, **OS Only**, **Ubuntu 24.04 LTS**.
2. **Add launch script**: open [`aws/launch.sh`](aws/launch.sh), choose **Copy raw file** above its text, and paste it. If your time zone isn't New York's, change it near the top, for example to `America/Denver`.
3. [SSH key](https://docs.aws.amazon.com/lightsail/latest/userguide/lightsail-how-to-set-up-ssh.html): **Create custom key**, **Create**, a name, **Generate key pair**. Keep the file safe, your only key.
4. Choose the plan above (with a public IPv4 address), name it `sales-suite`, **Create instance**. If AWS refuses this size to a new account, [ask for it](https://console.aws.amazon.com/support/home) under **Account and billing**.
5. Open the server, tab **Snapshots**: automatic snapshots on, **Yes, enable**. A server made [from one](https://docs.aws.amazon.com/lightsail/latest/userguide/lightsail-how-to-create-instance-from-snapshot.html) needs step 6 again: its firewall starts open.
6. Tab **Networking**: delete the HTTP rule. Edit the [SSH rule](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-editing-firewall-rules.html): **Restrict to IP address**, your own (search the web for "what is my IPv4"; it looks like 203.0.113.10; when it changes, set the new one here), and leave **Allow Lightsail browser SSH/RDP** on. If an IPv6 firewall is shown, delete both of its rules. Then in the menu on the left: **Networking**, [**Create static IP**](https://docs.aws.amazon.com/lightsail/latest/userguide/lightsail-create-static-ip.html), your server.
7. Wait about 10 minutes. Download [these files](https://github.com/lindenaaron1/sales-suite/archive/refs/heads/main.zip) to your computer. Windows: right-click the ZIP, **Properties**, tick **Unblock**, **OK**, then **Extract All**. Mac: double-click it. In the folder `aws`, double-click **connect.cmd** (Windows) or **connect.command** (Mac; if refused the first time: **System Settings**, **Privacy & Security**, **Open Anyway**). Give it the static IP and the key file. It remembers both.
8. Your browser opens `http://localhost:4620`. Leave the small window open. If Sales Suite is installed here too, close that first.
9. **Update:** on the server's page choose **Connect using SSH**. Paste `sudo sh /opt/sales-suite/aws/update.sh` there: clipboard icon, paste into its box, right-click the black window, Enter. If the new version doesn't start, the one before comes back. **Backup:** made every day, 14 stay. `sudo sh /opt/sales-suite/aws/backup.sh` makes one now, and with `restore` behind it puts one back; the state before stays 14 days.
10. **Stop paying:** first make a backup and copy it to your computer, as its last lines say. Then delete the server (its records and backups go too), the static IP and snapshots made by hand.

**Your AI** ([guide](AI-GUIDE.md)), after step 7: `ssh -i "<key file>" -o StrictHostKeyChecking=accept-new ubuntu@<address> docker exec -i sales-suite node /app/mcp.mjs`. Or `sales-suite.mcpb`, while connected.

Checked on AWS's pages, fresh Linux and Windows; not yet on a real Mac or in a real AWS account.
