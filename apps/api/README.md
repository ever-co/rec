# Ever Rec API

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Half-deleted accounts

When something of an account could not be deleted, the API deletes it later by itself. Deletions by
versions that did not do that yet may have left data of accounts whose sign-in is gone. This command
lists them, and changes nothing:

```bash
node dist/module/auth/cli/half-deleted-accounts.cli
```

Run it in the folder of the API (`/app/apps/api` in the image), with the API's environment. It prints
JSON: account ids, with the number of files and links, but no names, e-mail addresses or tokens.

- `beingDeleted: true`: the API is still deleting that account.
- An account that was removed by hand in the Firebase console is listed as well.
- An account deleted while the command runs can be listed too. Run it again to be sure.
