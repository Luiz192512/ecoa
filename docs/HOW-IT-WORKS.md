# How FewChat works, in plain words

You don't need any of this to use FewChat. It's here for when you're curious, or when something breaks and you want to know which piece to look at.

## The five pieces

| Piece | What it is | Where it lives |
| --- | --- | --- |
| **Instagram** | Where your followers comment and message you | Instagram |
| **Your Meta app** | Your permission slip. Instagram only lets a registered app read and send DMs for an account, so setup has you register one. It's free and only you use it. | developers.facebook.com |
| **Your FewChat** | A small program that is always on. It receives what happens on your Instagram and sends your replies. | Your Cloudflare account |
| **Your database** | Every conversation, contact, automation and number | Your Cloudflare account |
| **The console** | The website where you build automations, read your inbox and see your numbers. It's part of your FewChat, at your own address. | Your browser |

Nothing runs on your computer once setup is done. You can close the laptop: your automations keep answering.

## What happens when someone comments

Say your automation is "when someone comments `GUIDE` on this reel, DM them the guide".

1. **They comment "guide".** Instagram notices your Meta app is listening and sends your FewChat a short notification within a second. (That notification is called a *webhook*.)
2. **FewChat checks it's really Instagram.** Every notification is signed with your app's secret. Anything unsigned is thrown away.
3. **FewChat looks for a matching automation.** The keyword has to appear as a whole word. Capital letters don't matter: `guide`, `Guide` and `GUIDE!!` all match; `guides` does not.
4. **It sends your DM** through Instagram's official API, and your public reply under the comment if you wrote one.
5. **They tap your button.** Instagram tells FewChat, and the next message in your flow goes out.
6. **Everything is saved.** The conversation shows up in your Inbox and the numbers on the DMs page and on the automation go up.

Each person gets an automation once. If they comment the same keyword again, nothing is sent twice.

**When a post goes viral.** Instagram only lets an account start so many new conversations an hour (roughly 300). Past that, it refuses the DM to anyone who has never messaged you. FewChat doesn't give up on them: it replies under their comment telling them to DM you the keyword (a conversation *they* start isn't limited), sends the automation the moment they do, and quietly retries the rest once Instagram eases off. People who did get the DM get your normal public reply.

## What happens when someone DMs you

The same thing, without the comment. The message arrives in your Inbox right away. If you have an automation for a keyword in DMs, a story reply or a first-ever message, it runs. Otherwise the message waits for you to answer from the Inbox or from the Instagram app.

## What happens when you publish a post (Ecoa)

1. **You write it once** in "Criar post", adjust the caption per account and add media. The browser uploads files straight to your storage on Cloudflare (R2).
2. **Each account's version is checked** against that network's limits before it can be scheduled.
3. **Every minute, FewChat's job picks up what is due** and publishes it through each network's official API. The network fetches your media through a signed link that expires.
4. **Moving a post.** On the calendar, drag a draft or scheduled post to another day (the time stays), or open it and change the date. A post that is publishing or already out can't move.
5. **One brand at a time.** The brand switcher under the logo (computer and tablet) filters Início, Criar post, Calendário, Analytics and Contas.
6. **A post that fails shows the network's reason** on the calendar, and your phone gets an alert if you set one up. When FewChat can't tell whether a post went out, it doesn't try again by itself: check the network first, so nothing is posted twice.
7. **If you chose an automation**, it is attached to the Instagram post as soon as it is live.

Numbers in "Analytics" are collected from the networks every hour. LinkedIn gives none for personal profiles. The tokens that let Ecoa post are stored encrypted in your database, with a key (`HUB_TOKEN_KEY`) that lives only in your Worker's secrets.

## The 24-hour rule

Instagram's most important rule for any DM tool: **an automated message can only be sent within 24 hours of that person's last message, comment or button tap.** After that the door closes until they write again. FewChat never sends outside it, and each conversation in the Inbox shows how long is left.

You, by hand, can always reply from the Instagram app. The rule is only for automation.

## Your passwords and keys

Setup makes them on your computer and puts them in two places:

- **`.env`** in this folder: your own copy.
- **Your Worker's secrets** on Cloudflare: stored encrypted. They can be used by your FewChat but never read back out, not even by you.

`MY-SETUP.md` also has your console password, so you can find it. All of these files are ignored by git, which means they're never uploaded if you share your code.

## How updates work

`npm run update` downloads the newest FewChat, applies any database changes it brings (each change is applied once and ticked off), and puts the new version live. Your settings live in `fewchat.config.json` and `.env`, which updates never touch.

## What it costs to run

- **Cloudflare's Workers Paid plan, $5 a month.** FewChat needs it for real use. Setting up and trying FewChat on the free plan costs nothing, but the free plan stops every run after 10 milliseconds of processing, and FewChat's every-minute job (delays longer than 15 seconds, follow-ups, retries, broadcasts, phone alerts, picking up missed messages) needs more than that once you're really using it. The free plan also caps the database at 5 million rows read and 100,000 written a day, which a real inbox goes through. Workers Paid doesn't charge per contact: it includes 10 million requests and 25 billion database rows read a month, and past that it bills by usage, not by contacts. Upgrade at dash.cloudflare.com → Workers & Pages → Plans.
- **The AI replies**, if you turn them on, are billed by Anthropic for what they write: roughly a few cents per conversation.
- **Instagram and Meta** charge nothing.

## Glossary

- **API**: the official door a program uses to talk to a service. FewChat only uses Instagram's official one.
- **Automation**: one "when this happens, send that" that you built in the console. Also called a flow.
- **Cloudflare**: the company whose computers run your FewChat.
- **Console**: FewChat's website, at your own address ending in `/admin`.
- **D1**: Cloudflare's name for the database.
- **Deploy**: put a version of FewChat live. Setup and update do it for you.
- **Keyword**: the word that starts an automation.
- **Meta app**: your registration with Meta that lets FewChat act for your Instagram account.
- **Node.js**: the free program that runs FewChat's setup on your computer.
- **Private reply**: Instagram's name for the DM a tool may send to someone who just commented. One per comment.
- **Queue**: a waiting line for outgoing messages, so they go out in order and under Instagram's hourly limit.
- **Secret**: a password or key stored encrypted in your Worker.
- **Terminal**: the app where you type commands (Terminal on a Mac, PowerShell on Windows).
- **Token**: Instagram's 60-day pass that lets FewChat act for your account. FewChat renews it by itself.
- **Trigger**: what starts an automation: a comment, a story reply, a DM keyword.
- **Webhook**: the notification Instagram sends your FewChat the moment something happens.
- **Worker**: Cloudflare's name for a small always-on program. Your FewChat is one.
- **wrangler**: Cloudflare's command-line tool. Setup drives it for you.
