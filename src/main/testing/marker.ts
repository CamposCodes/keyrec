// Every test seam carries this string, so that the build test (tests/unit/testing/build.test.ts) can
// tell whether any of them reached a production bundle: a production build must not contain it.
// Nothing outside src/main/testing may import this file.
export const TEST_SEAM_MARKER = '__KEYREC_TEST_SEAM__'
