-- The library fixture of STO-02 (docs/plan/05-test-strategy.md section 13): 20 recordings and the
-- transcripts of 18 of them, for the tests of LibraryService and its full-text search.
--
-- It is data, not schema. A test opens a real database with the migrations of migrations/*.sql and
-- then runs this file on it:
--
--     const db = openLibraryDatabase({ path })
--     db.exec(readFileSync('tests/fixtures/library/seed.sql', 'utf8'))
--
-- The index of the search (transcripts_fts) is not mentioned here: the triggers of the schema fill
-- it when a transcript is inserted, which is also part of what the tests check. The column names are
-- spelled out in every INSERT, so a column that a later migration adds does not break this file.
--
-- Everything is made up. The recordings are in the layout of docs/plan/04 section 4.3 (one folder per
-- recording, under /home/keyrec-test/Videos/KEYREC). Times are fixed, in milliseconds since the
-- epoch (UTC), from 2026-09-02 to 2026-11-27. Ids are 5eed0000-0000-4000-8000-0000000000NN, with NN
-- the number of the recording below.
--
--  NN  title                                    status      transcript
--  01  Weekly sync                              finalized   en, base
--  02  Budget review Q4                         finalized   en, small ("budget", "well-known")
--  03  Roadmap planning                         finalized   en, base ("roadmap" three times, "budget")
--  04  Reunião de lançamento                    finalized   pt, small ("lançamento" twice, "orçamento")
--  05  KEYREC_2026-10-01_08-45-10               finalized   en, tiny ("don't", "re-use", "Q4")
--  06  Coffee chat                              missing     none
--  07  Planejamento do lançamento em São Paulo  finalized   pt, base ("lançamento", "São Paulo", "café")
--  08  Search syntax notes                      finalized   en, base (AND OR NOT NEAR, quotes, "*", ":")
--  09  Roadmap review                           finalized   en, medium ("roadmap")
--  10  Orçamento anual                          finalized   pt, small ("orçamento")
--  11  Budget kickoff (audio only)              finalized   en, tiny ("budget"); audio only
--  12  Café avec François                       finalized   fr, base ("café", "François"); audio only
--  13  Sprint demo                              finalized   pt, small ("lançamentos")
--  14  Estimates                                finalized   en, base ("naïve")
--  15  Failed transcription example             finalized   a failed run: TRX_E_WHISPER_FAILED, no text
--  16  Offsite logistics                        finalized   en, base ("Zürich")
--  17  Deploy rehearsal                         finalized   en, base ("deploy" four times)
--  18  Release checklist                        missing     en, base ("deploy" once, "vanished")
--  19  Old demo (removed)                       deleted     en, tiny ("obsolete"): a row that is
--                                                           left in the database on purpose, to check
--                                                           that a search never shows it
--  20  Recording in progress                    recording   none
--
-- 16 and 17 started at the same millisecond, to check the order of equal times (the larger id first).

INSERT INTO recordings (id, title, created_at, updated_at, duration_ms, file_path, file_size, container, video_codec, audio_tracks, source_kind, source_label, thumb_path, status) VALUES
  ('5eed0000-0000-4000-8000-000000000001', 'Weekly sync', 1788339600000, 1788343392000, 3792000, '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-02_09-00-00/video.webm', 412345678, 'webm', 'vp9', '["mic","system"]', 'screen', 'Display 1', '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-02_09-00-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000002', 'Budget review Q4', 1788964200000, 1788966900000, 2700000, '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-09_14-30-00/video.webm', 298765432, 'webm', 'vp9', '["mic","system"]', 'window', 'Spreadsheet - budget-q4.xlsx', '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-09_14-30-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000003', 'Roadmap planning', 1789553700000, 1789559100000, 5400000, '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-16_10-15-00/video.mp4', 702345678, 'mp4', 'h264', '["mic","system"]', 'screen', 'Display 1', '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-16_10-15-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000004', 'Reunião de lançamento', 1790168400000, 1790171400000, 3000000, '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-23_13-00-00/video.webm', 331234567, 'webm', 'vp9', '["mic"]', 'window', 'Video call', '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-23_13-00-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000005', 'KEYREC_2026-10-01_08-45-10', 1790844310000, 1790844910000, 600000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-01_08-45-10/video.webm', 45678901, 'webm', 'vp8', '["mic"]', 'region', 'Region 1280x720', NULL, 'finalized'),
  ('5eed0000-0000-4000-8000-000000000006', 'Coffee chat', 1791043200000, 1791044400000, 1200000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-03_16-00-00/video.webm', 88123456, 'webm', 'vp9', '["mic","system"]', 'screen', 'Display 2', NULL, 'missing'),
  ('5eed0000-0000-4000-8000-000000000007', 'Planejamento do lançamento em São Paulo', 1791374400000, 1791378600000, 4200000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-07_12-00-00/video.mp4', 512345678, 'mp4', 'h264', '["mic","system"]', 'window', 'Slides - lançamento.pptx', '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-07_12-00-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000008', 'Search syntax notes', 1791622800000, 1791623700000, 900000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-10_09-00-00/video.webm', 61234567, 'webm', 'vp9', '["mic"]', 'screen', 'Display 1', '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-10_09-00-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000009', 'Roadmap review', 1791990000000, 1791991800000, 1800000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-14_15-00-00/video.webm', 143210987, 'webm', 'vp9', '["mic","system"]', 'window', 'Roadmap board', '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-14_15-00-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000010', 'Orçamento anual', 1792234800000, 1792237200000, 2400000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-17_11-00-00/video.webm', 232109876, 'webm', 'vp9', '["mic","system"]', 'screen', 'Display 1', '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-17_11-00-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000011', 'Budget kickoff (audio only)', 1792569600000, 1792571100000, 1500000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-21_08-00-00/audio.webm', 11234567, 'webm', NULL, '["mic"]', 'audio', NULL, NULL, 'finalized'),
  ('5eed0000-0000-4000-8000-000000000012', 'Café avec François', 1792836000000, 1792837000000, 1000000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-24_10-00-00/audio.webm', 8123456, 'webm', NULL, '["mic"]', 'audio', NULL, NULL, 'finalized'),
  ('5eed0000-0000-4000-8000-000000000013', 'Sprint demo', 1793196000000, 1793198100000, 2100000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-28_14-00-00/video.webm', 256789012, 'webm', 'vp9', '["mic","system"]', 'screen', 'Display 1', '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-28_14-00-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000014', 'Estimates', 1793611800000, 1793613100000, 1300000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-02_09-30-00/video.webm', 101234567, 'webm', 'vp9', '["mic"]', 'window', 'Planning doc', '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-02_09-30-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000015', 'Failed transcription example', 1793872800000, 1793873600000, 800000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-05_10-00-00/video.webm', 70123456, 'webm', 'vp9', '["mic"]', 'screen', 'Display 1', '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-05_10-00-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000016', 'Offsite logistics', 1794243600000, 1794244700000, 1100000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-09_17-00-00/video.webm', 90123456, 'webm', 'vp9', '["mic"]', 'window', 'Travel booking', '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-09_17-00-00/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000017', 'Deploy rehearsal', 1794243600000, 1794245600000, 2000000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-09_17-00-00-2/video.webm', 190123456, 'webm', 'vp9', '["mic","system"]', 'screen', 'Display 1', '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-09_17-00-00-2/thumb.jpg', 'finalized'),
  ('5eed0000-0000-4000-8000-000000000018', 'Release checklist', 1794992400000, 1794993100000, 700000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-18_09-00-00/video.webm', 55123456, 'webm', 'vp9', '["mic"]', 'screen', 'Display 1', '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-18_09-00-00/thumb.jpg', 'missing'),
  ('5eed0000-0000-4000-8000-000000000019', 'Old demo (removed)', 1795168800000, 1795169300000, 500000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-20_10-00-00/video.webm', 40123456, 'webm', 'vp9', '["mic"]', 'window', 'Demo app', '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-20_10-00-00/thumb.jpg', 'deleted'),
  ('5eed0000-0000-4000-8000-000000000020', 'Recording in progress', 1795780800000, 1795780800000, 0, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-27_12-00-00/video.part.webm', 1234567, 'webm', NULL, '["mic","system"]', 'screen', 'Display 1', NULL, 'recording');

INSERT INTO transcripts (id, recording_id, status, model, language, duration_ms, word_count, created_at, json_path, error, text) VALUES
  (1, '5eed0000-0000-4000-8000-000000000001', 'done', 'base', 'en', 3792000, 51, 1788343512000, '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-02_09-00-00/transcript.json', NULL,
   'Good morning everyone, let''s start with the status of the design system. The new icon set is ready and the team will review it on Thursday. We also need an owner for the onboarding checklist before the end of the month. Let''s move on to the open questions from last week.'),
  (2, '5eed0000-0000-4000-8000-000000000002', 'done', 'small', 'en', 2700000, 63, 1788967020000, '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-09_14-30-00/transcript.json', NULL,
   'Thanks for joining, today we go through the budget for the fourth quarter. The hosting costs are well-known by now, so I will skip straight to hiring. We are about eight percent under budget, mostly because two roles are still open. If we hire both in November the numbers flip, so keep that in mind. Any questions before we send this to finance?'),
  (3, '5eed0000-0000-4000-8000-000000000003', 'done', 'base', 'en', 5400000, 49, 1789559220000, '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-16_10-15-00/transcript.json', NULL,
   'Welcome to roadmap planning for the first half of 2027. The roadmap has three themes: reliability, onboarding, and the new editor. Reliability gets the largest share of the budget, since the last outage hurt. We will publish the roadmap to the whole company on the first Monday of December.'),
  (4, '5eed0000-0000-4000-8000-000000000004', 'done', 'small', 'pt', 3000000, 45, 1790171520000, '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-23_13-00-00/transcript.json', NULL,
   'Bom dia a todos, vamos falar do lançamento do novo produto. O orçamento de marketing já foi aprovado, mas ainda falta definir a data. A equipe de suporte precisa de duas semanas de treinamento antes do lançamento. Fechamos então o dia dez de dezembro, combinado?'),
  (5, '5eed0000-0000-4000-8000-000000000005', 'done', 'tiny', 'en', 600000, 28, 1790845030000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-01_08-45-10/transcript.json', NULL,
   'I don''t think we should re-use the old onboarding screens. The numbers changed in Q4, so the copy needs another pass. OK, I''ll send the draft by Friday.'),
  (6, '5eed0000-0000-4000-8000-000000000007', 'done', 'base', 'pt', 4200000, 40, 1791378720000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-07_12-00-00/transcript.json', NULL,
   'Nesta reunião vamos planejar o lançamento em São Paulo. O evento será no auditório da sede, com capacidade para duzentas pessoas. Precisamos confirmar o café da manhã e o transporte dos convidados. Depois do lançamento, a equipe segue para Curitiba.'),
  (7, '5eed0000-0000-4000-8000-000000000008', 'done', 'base', 'en', 900000, 40, 1791623820000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-10_09-00-00/transcript.json', NULL,
   'Notes on search syntax: the words AND, OR, NOT and NEAR are operators in some engines. He said "ship it" and left, which is a quote, not a command. Prefix* matching, column:filter and -minus should be searched as plain text.'),
  (8, '5eed0000-0000-4000-8000-000000000009', 'done', 'medium', 'en', 1800000, 31, 1791991920000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-14_15-00-00/transcript.json', NULL,
   'Quick review of the roadmap before the board meeting. The editor milestone slipped by two weeks, everything else is on track. We should show the revised roadmap, not the original one.'),
  (9, '5eed0000-0000-4000-8000-000000000010', 'done', 'small', 'pt', 2400000, 31, 1792237320000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-17_11-00-00/transcript.json', NULL,
   'Vamos revisar o orçamento anual, começando pelas despesas fixas. O aluguel e os servidores representam sessenta por cento do orçamento. Para o próximo ano queremos reduzir esse valor sem perder qualidade.'),
  (10, '5eed0000-0000-4000-8000-000000000011', 'done', 'tiny', 'en', 1500000, 19, 1792571220000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-21_08-00-00/transcript.json', NULL,
   'This is a short audio note about the budget kickoff. Remember to invite finance and the two team leads.'),
  (11, '5eed0000-0000-4000-8000-000000000012', 'done', 'base', 'fr', 1000000, 24, 1792837120000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-24_10-00-00/transcript.json', NULL,
   'Bonjour François, on prend un café avant de commencer ? Oui, avec plaisir, j''ai quelques idées pour le projet. Parfait, voyons d''abord le calendrier.'),
  (12, '5eed0000-0000-4000-8000-000000000013', 'done', 'small', 'pt', 2100000, 29, 1793198220000, '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-28_14-00-00/transcript.json', NULL,
   'Na demo desta sprint mostramos os últimos lançamentos da plataforma. A nova tela de configurações ficou muito mais simples. Também corrigimos o problema de áudio que afetava alguns usuários.'),
  (13, '5eed0000-0000-4000-8000-000000000014', 'done', 'base', 'en', 1300000, 31, 1793613220000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-02_09-30-00/transcript.json', NULL,
   'My first estimate was naïve, I forgot about the migration work. With the migration it is closer to six weeks than three. Let''s write that down and revisit it on Monday.'),
  (14, '5eed0000-0000-4000-8000-000000000015', 'error', 'base', NULL, 800000, 0, 1793873720000, NULL, 'TRX_E_WHISPER_FAILED', ''),
  (15, '5eed0000-0000-4000-8000-000000000016', 'done', 'base', 'en', 1100000, 28, 1794244820000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-09_17-00-00/transcript.json', NULL,
   'For the offsite in Zürich we need flights for twelve people. Hotel prices are high in October, so let''s decide this week. I''ll share the shortlist after lunch.'),
  (16, '5eed0000-0000-4000-8000-000000000017', 'done', 'base', 'en', 2000000, 51, 1794245720000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-09_17-00-00-2/transcript.json', NULL,
   'We rehearse the deploy one more time before the release. First deploy to staging, then wait ten minutes for the smoke tests. If the smoke tests pass we deploy to one percent of users. The rollback plan is the same: redeploy the previous build. Good, that is the whole deploy checklist.'),
  (17, '5eed0000-0000-4000-8000-000000000018', 'done', 'base', 'en', 700000, 23, 1794993220000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-18_09-00-00/transcript.json', NULL,
   'The release checklist is short, but we deploy on Friday. Last time the staging notes vanished from the wiki, so keep a copy.'),
  (18, '5eed0000-0000-4000-8000-000000000019', 'done', 'tiny', 'en', 500000, 16, 1795169420000, '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-20_10-00-00/transcript.json', NULL,
   'This obsolete demo was removed from the library. Nobody should find these words in a search.');
