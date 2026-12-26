import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { FileStorageService } from '../server/storage-service';

async function runTests() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-learning-studio-test-'));
  console.log('Running Local-First Storage Service tests in:', tempRoot);

  try {
    const svc = new FileStorageService({ dataDir: tempRoot, mode: 'portable' });

    // 1. Directory tree verification
    for (const rel of [
      'config/settings.json',
      'config/providers.json',
      'listening/books',
      'flashcards/decks',
      'documents/pdf',
      'documents/word',
      'documents/excel',
      'documents/slides',
      'documents/extracted',
      'reading/passages',
      'reading/results',
      'notes',
      'chats/conversations',
      'dictionary/bookmarks.json',
      'backups',
      'cache',
      'logs',
    ]) {
      assert.equal(fs.existsSync(path.join(tempRoot, rel)), true, `Missing required path: ${rel}`);
    }
    console.log('  [PASS] Directory structure & auto-seeding');

    // 2. Path traversal confinement check
    assert.throws(() => svc.resolveSafe('..', 'outside.txt'));
    assert.throws(() => svc.resolveWithin(path.join(tempRoot, 'notes'), '../../etc/passwd'));
    console.log('  [PASS] Path traversal confinement');

    // 3. Atomic write & concurrent write queue safety
    const noteRes = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        svc.saveNote({
          id: 'note_concurrent',
          title: `Note v${i}`,
          content: `# Heading ${i}\n\nLine ${i}`,
        })
      )
    );
    assert.equal(noteRes.length, 12);
    const loaded = svc.getNoteContent('note_concurrent');
    assert.ok(loaded.content.includes('# Heading'));
    console.log('  [PASS] Atomic write & concurrent write queue');

    // 4. Index corruption recovery
    fs.writeFileSync(path.join(tempRoot, 'listening', 'index.json'), '{CORRUPTED JSON', 'utf-8');
    const recoveredBooks = svc.getListeningBooks();
    assert.ok(recoveredBooks.length >= 3, 'Should recover listening index from book.json folders');
    console.log('  [PASS] Index corruption auto-recovery');

    // 5. Flashcard SM-2 review progression
    const decks = svc.getFlashcardDecks();
    assert.ok(decks.length >= 2);
    const full = svc.getFlashcardDeckFull(decks[0].id);
    const prog = await svc.recordCardReview(decks[0].id, full.cards[0].id, 'good');
    assert.equal(prog.correctCount, 1);
    assert.ok(prog.intervalDays >= 1);
    console.log('  [PASS] Flashcard SM-2 review persistence');

    // 6. Cache clear isolation (must NOT delete learning data)
    const cacheFile = path.join(tempRoot, 'cache', 'temp-preview.bin');
    fs.writeFileSync(cacheFile, Buffer.alloc(4096));
    const cleared = svc.clearCache();
    assert.equal(cleared.freedBytes, 4096);
    assert.equal(fs.existsSync(cacheFile), false);
    assert.ok(svc.getNotes().length >= 2, 'Notes must remain intact after cache clear');
    console.log('  [PASS] Cache clear preserves learning data');

    // 7. Full ZIP Backup + Validation + Restore
    const backup = svc.createBackup();
    assert.equal(backup.valid, true);
    const backupZipPath = path.join(tempRoot, 'backups', backup.fileName);
    const report = svc.validateBackupZip(backupZipPath);
    assert.equal(report.valid, true);
    assert.ok(report.fileCount > 5);
    const restoreRes = svc.restoreBackupFromZip(backupZipPath);
    assert.ok(restoreRes.restoredFiles > 5);
    console.log('  [PASS] ZIP backup, manifest validation, and restore');

    // 8. Zip Slip attack rejection
    const evilZipPath = path.join(tempRoot, 'cache', 'evil.zip');
    const evilZip = new AdmZip();
    evilZip.addFile('../../escape.txt', Buffer.from('bad'));
    evilZip.writeZip(evilZipPath);
    const evilReport = svc.validateBackupZip(evilZipPath);
    assert.equal(evilReport.valid, false);
    assert.throws(() => svc.restoreBackupFromZip(evilZipPath));
    console.log('  [PASS] Zip Slip protection rejected malicious archive');

    // 9. Deck ZIP export
    const deckZip = svc.exportDeckAsZipBuffer(decks[0].id);
    assert.ok(deckZip.buffer.length > 100);
    console.log('  [PASS] Flashcard deck ZIP export');

    console.log('\nAll 9 Local-First storage tests passed!');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Storage test failed:', err);
  process.exit(1);
});
