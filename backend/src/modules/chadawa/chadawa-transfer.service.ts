import { Inject, Injectable } from '@nestjs/common';
import { SplitPaymentService } from '../temples/split/split-payment.service.js';
import { ChadawaPaymentStore } from './chadawa-payment.store.js';
import { CHADAWA_REPOSITORY, type ChadawaRepository } from './repositories/chadawa.repository.js';

/** `chadawa.transfer-sync`: after a capture, learn the Route transfer's id and status from the provider. */
@Injectable()
export class ChadawaTransferService {
  constructor(
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
    private readonly split: SplitPaymentService,
    private readonly store: ChadawaPaymentStore,
  ) {}

  /**
   * Throws while the provider does not show the transfer yet (Razorpay creates it asynchronously), so the job retries with
   * its backoff. A `transfer.processed` webhook that arrives first makes this a no-op.
   */
  async sync(transactionId: string): Promise<void> {
    const tx = await this.repo.findTransaction(transactionId);
    if (!tx || tx.status !== 'paid') return;
    if (tx.transferStatus === 'processed' || tx.transferStatus === 'reversed') return;
    const synced = await this.split.syncTransfer(this.store, tx);
    if (!synced) throw new Error(`transfer of ${tx.reference} is not visible at the provider yet`);
  }
}
