/**
 * Lists the accounts that deletions of earlier versions left behind, see `half-deleted-accounts.ts`.
 * Changes nothing. In the folder of the API, with its environment:
 *
 *   node dist/module/auth/cli/half-deleted-accounts.cli
 */
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type * as admin from 'firebase-admin';
import { FIREBASE_ADMIN } from '../../firebase/firebase.constants';
import { FirebaseModule } from '../../firebase/firebase.module';
import { findHalfDeletedAccounts } from './half-deleted-accounts';

// Only Firebase: with the API's own modules its background jobs would start too.
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: process.env.NODE_ENV === 'production' ? '.env' : `.env.dev`,
    }),
    FirebaseModule,
  ],
})
class HalfDeletedAccountsModule {}

async function main(): Promise<void> {
  const context = await NestFactory.createApplicationContext(
    HalfDeletedAccountsModule,
    { logger: ['error', 'warn'], abortOnError: false },
  );
  const app = context.get<admin.app.App>(FIREBASE_ADMIN);
  try {
    const found = await findHalfDeletedAccounts(app);
    process.stdout.write(`${JSON.stringify(found, null, 2)}\n`);
  } finally {
    await context.close();
    await app.delete();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
