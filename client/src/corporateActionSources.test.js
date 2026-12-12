import test from "node:test";
import assert from "node:assert/strict";
import { getSafeCorporateActionSourceLinks } from "./corporateActionSources.js";

test("accepts official HDFC Bank and NSE HTTPS URLs", () => {
  const urls = [
    "https://www.hdfc.bank.in/disclosure.pdf",
    "https://www.nseindia.com/get-quote/equity/HDFCBANK",
  ].join("\n");

  assert.equal(getSafeCorporateActionSourceLinks(urls).length, 2);
});

test("accepts legitimate subdomains of trusted hosts", () => {
  assert.deepEqual(
    getSafeCorporateActionSourceLinks("https://archives.nseindia.com/file.pdf"),
    ["https://archives.nseindia.com/file.pdf"]
  );
});

test("rejects JavaScript and other unsafe schemes", () => {
  const urls = [
    "javascript:alert(1)",
    "data:text/html,test",
    "http://nseindia.com/file.pdf",
    "ftp://nseindia.com/file.pdf",
  ].join("\n");

  assert.deepEqual(getSafeCorporateActionSourceLinks(urls), []);
});

test("rejects untrusted hosts and lookalike domains", () => {
  const urls = [
    "https://example.com/file.pdf",
    "https://nseindia.com.example.com/file.pdf",
    "https://fake-nseindia.com/file.pdf",
    "https://hdfc.bank.in.attacker.com/file.pdf",
  ].join("\n");

  assert.deepEqual(getSafeCorporateActionSourceLinks(urls), []);
});

test("rejects URLs containing embedded credentials", () => {
  assert.deepEqual(
    getSafeCorporateActionSourceLinks("https://user:pass@nseindia.com/file.pdf"),
    []
  );
});

test("rejects malformed URLs and ignores empty entries", () => {
  assert.deepEqual(
    getSafeCorporateActionSourceLinks("\nnot-a-url\nhttps://nseindia.com/file.pdf\n"),
    ["https://nseindia.com/file.pdf"]
  );
});

test("returns an empty list for missing or non-string values", () => {
  assert.deepEqual(getSafeCorporateActionSourceLinks(null), []);
  assert.deepEqual(getSafeCorporateActionSourceLinks(undefined), []);
});
