import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { pageKeys, pagePath, renderPage, root, translations } from "../scripts/build-site.mjs";
import { site } from "../site.config.mjs";

const documents = [];
for (const language of ["en", "ja"]) {
  for (const key of pageKeys) {
    const pathname = pagePath(language, key);
    const file = resolve(root, "docs", pathname.slice(site.basePath.length), "index.html");
    documents.push({ language, key, pathname, file, html: readFileSync(file, "utf8") });
  }
}
const byPath = new Map(documents.map((page) => [page.pathname, page]));
const ids = (html) => [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const references = (html) => [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((match) => match[1].replaceAll("&amp;", "&"));

for (const page of documents) {
  const label = `${page.language}/${page.key}`;
  test(`${label}: committed HTML is reproducible and fully static`, () => {
    assert.equal(page.html, renderPage(page.language, page.key));
    assert.ok(!/[ \t]+$/m.test(page.html), "Generated HTML has no trailing whitespace");
    assert.match(page.html, new RegExp(`<html lang="${page.language}">`));
    assert.equal((page.html.match(/<h1>/g) ?? []).length, 1);
    assert.ok(page.html.includes('<meta name="viewport" content="width=device-width, initial-scale=1">'));
    assert.ok(page.html.includes('<main id="main" tabindex="-1">'));
    assert.ok(page.html.includes('class="skip-link" href="#main"'));
    assert.equal(new Set(ids(page.html)).size, ids(page.html).length, "No duplicate anchors");
    assert.ok(!/<li><a href="#[^"]+">\d+\./.test(page.html), "Contents list does not duplicate ordered-list numbers");
    assert.ok(!/<(?:script|iframe|form|object|embed|video|audio)\b/i.test(page.html));
    assert.ok(!/\son\w+\s*=/i.test(page.html), "No inline event handlers");
    assert.ok(page.html.includes("connect-src 'none'"));
    assert.ok(page.html.includes("font-src 'none'"));
    assert.ok(page.html.includes('<meta name="referrer" content="no-referrer">'));
  });

  test(`${label}: all local links, anchors and assets work beneath the Pages subpath`, () => {
    for (const href of references(page.html)) {
      const url = new URL(href, `${site.origin}${page.pathname}`);
      if (url.protocol === "mailto:") {
        assert.equal(decodeURIComponent(url.pathname), site.contact);
        continue;
      }
      assert.equal(url.protocol, "https:");
      if (url.origin !== site.origin) continue;
      assert.ok(url.pathname.startsWith(site.basePath), `Escapes project subpath: ${href}`);
      const target = byPath.get(url.pathname);
      if (target) {
        if (url.hash) assert.ok(ids(target.html).includes(decodeURIComponent(url.hash.slice(1))), `Missing anchor: ${href}`);
      } else {
        assert.ok(existsSync(resolve(root, "docs", url.pathname.slice(site.basePath.length))), `Missing asset: ${href}`);
      }
    }
  });

  test(`${label}: language switch preserves the selected document`, () => {
    const switcher = page.html.match(/<nav class="language-switch"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    assert.ok(switcher);
    for (const language of ["en", "ja"]) {
      assert.ok(switcher.includes(`href="${pagePath(language, page.key)}"`));
      assert.ok(switcher.includes(`lang="${language}" hreflang="${language}"`));
      assert.ok(page.html.includes(`hreflang="${language}" href="${site.origin}${pagePath(language, page.key)}"`));
    }
    assert.equal((switcher.match(/aria-current="true"/g) ?? []).length, 1);
  });

  test(`${label}: finalized date/contact remain without internal commentary or geographic exclusions`, () => {
    assert.equal(site.effectiveDate, "2026-11-01");
    assert.ok(!page.html.includes("noindex"));
    assert.ok(!page.html.includes('class="draft-notice"'));
    assert.ok(!page.html.includes('class="review-note"'));
    assert.ok(!/\bdraft\b|tentative|publication blocker|publication review|owner.review|audited version|草案|未施行|公開前の確認|確認対象のバージョン/i.test(page.html));
    assert.ok(!/European Union|\bEU\b|加盟27|27 European|27 EU/.test(page.html));
    assert.equal(page.html.includes('<time datetime="2026-11-01">'), page.key !== "support");
    assert.ok(page.html.includes(site.contact));
    assert.ok(!page.html.includes("tel:"));
    assert.ok(!page.html.includes("〒"));
    assert.ok(!page.html.includes("MyPayce Inc"));
  });

  test(`${label}: background resources are exclusively local`, () => {
    const resourceTags = [...page.html.matchAll(/<(?:link|img|source|script)\b[^>]*>/gi)].map((match) => match[0]);
    for (const tag of resourceTags) {
      if (tag.includes('rel="canonical"') || tag.includes('rel="alternate"')) continue;
      for (const href of references(tag)) assert.ok(href.startsWith(site.basePath), `Third-party resource: ${tag}`);
    }
  });
}

test("English and Japanese have corresponding legal sections in the same order", () => {
  for (const key of pageKeys) {
    assert.deepEqual(translations.en.pages[key].sections.map((section) => section.id), translations.ja.pages[key].sections.map((section) => section.id));
  }
});

test("Terms link the same-language privacy document", () => {
  for (const language of ["en", "ja"]) {
    const section = translations[language].pages.terms.sections.find((section) => section.id === "privacy");
    assert.ok(section.html.includes(`href="${pagePath(language, "privacy")}"`));
  }
});

test("Lifetime preserves current/future local features and separates subscription cancellation", () => {
  const english = translations.en.pages.terms.sections.find((section) => section.id === "lifetime").html;
  const japanese = translations.ja.pages.terms.sections.find((section) => section.id === "lifetime").html;
  assert.match(english, /current and future Local Pro features/);
  assert.match(english, /Separately priced online or AI services are not included/);
  assert.match(english, /one-time, non-consumable/);
  assert.match(japanese, /現在と今後のローカルPro機能/);
  assert.match(japanese, /別料金のオンライン・AIサービスは含まれません/);
  assert.match(japanese, /非消耗型/);
  const requests = translations.en.pages.privacy.sections.find((section) => section.id === "requests").html;
  assert.match(requests, /does not cancel an Apple subscription/);
  assert.match(requests, /cannot remotely inspect/);
});

test("geographic distribution and unresolved disclosure research stay in internal documentation", () => {
  const research = readFileSync(join(root, "review/legal-review.md"), "utf8");
  assert.ok(research.includes("27 EU member countries"));
  assert.ok(research.includes("disclosure-on-request"));
  for (const page of documents) {
    assert.ok(!/claim compliance everywhere|declaration of worldwide compliance|すべての地域の法令適合|世界各国の法令/.test(page.html));
  }
});

test("privacy policies disclose each actual external processing context", () => {
  for (const language of ["en", "ja"]) {
    const policy = translations[language].pages.privacy.sections.map((section) => section.html).join("\n");
    for (const name of ["SQLite", "RevenueCat", "Apple", "Expo", "Gmail", "GitHub", "iCloud"]) {
      assert.ok(policy.includes(name), `${language}: ${name}`);
    }
    assert.ok(language === "en" ? policy.includes("unencrypted") : policy.includes("暗号化されていない"));
    assert.ok(language === "en" ? policy.includes("lock screen") : policy.includes("ロック画面"));
  }
});

function contrast(foreground, background) {
  function luminance(hex) {
    const rgb = hex.match(/[a-f\d]{2}/gi).map((component) => parseInt(component, 16) / 255)
      .map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
    return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
  }
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

test("shared CSS supports wrapping, small screens, print, focus and readable text contrast", () => {
  const css = readFileSync(join(root, "docs/assets/styles.css"), "utf8");
  assert.match(css, /@media \(max-width: 560px\)/);
  assert.match(css, /@media print/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /flex-wrap: wrap/);
  assert.ok(!/@import|url\s*\(/i.test(css));
  assert.ok(!/overflow:\s*hidden|text-overflow:\s*ellipsis|white-space:\s*nowrap/.test(css));
  for (const [ink, surface] of [["1a1c1b", "faf9f7"], ["40484b", "faf9f7"], ["dce7e3", "003741"], ["674716", "f5ede0"]]) {
    assert.ok(contrast(ink, surface) >= 4.5);
  }
});

test("hosting has no custom domain, application dependencies or deployment workflow", () => {
  assert.ok(existsSync(join(root, "docs/.nojekyll")));
  assert.ok(!existsSync(join(root, "docs/CNAME")));
  assert.ok(!existsSync(join(root, ".github/workflows")));
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  const allowed = new Set(["assets", "index.html", "privacy", "terms", "support", "ja", ".nojekyll"]);
  assert.ok(readdirSync(join(root, "docs")).every((name) => allowed.has(name)), "Review notes stay outside the hosted folder");
});


test("support pages expose the requested email and are linked from every same-language page", () => {
  assert.equal(pagePath("en", "support"), "/mypayce-legal/support/");
  assert.equal(pagePath("ja", "support"), "/mypayce-legal/ja/support/");
  for (const language of ["en", "ja"]) {
    const support = byPath.get(pagePath(language, "support"));
    assert.ok(support.html.includes(">kaiomote10+mypayce@gmail.com</a>"));
    const email = references(support.html).find((href) => href.startsWith("mailto:"));
    assert.equal(decodeURIComponent(new URL(email).pathname).toLowerCase(), "kaiomote10+mypayce@gmail.com");
    assert.ok(email.includes("%2B"));
    assert.ok(!support.html.includes('class="contents"'));
    assert.ok(!support.html.includes('class="effective-date"'));
    for (const page of documents.filter((page) => page.language === language)) {
      const navigation = page.html.match(/<nav class="primary-navigation"[^>]*>([\s\S]*?)<\/nav>/)[1];
      assert.ok(navigation.includes(`href="${support.pathname}"`));
    }
  }
});

const releaseDisclosures = {
  "privacy/local-data": {
    en: [/Goal Planner/, /approved plans/, /including restorations/, /calculates goal progress on your device/, /saves some progress information/, /exports include these saved records/],
    ja: [/目標プランナー/, /承認したプラン/, /予算の変更や復元の履歴/, /進捗は端末内で計算/, /進捗情報の一部を保存/, /書き出しに含まれます/],
  },
  "privacy/feedback": {
    en: [/system share sheet/, /user-directed export/, /sensitive financial records/, /app’s cache/],
    ja: [/システムの共有機能/, /利用者の操作による書き出し/, /機微な家計情報/, /アプリのキャッシュ/],
  },
  "privacy/retention": {
    en: [/attempts to remove/, /abandoned copies/, /If cleanup fails, the app tries again/, /next fresh launch/, /even if you reset or restore/, /recipient or storage provider/],
    ja: [/削除を試み/, /使われなくなったコピー/, /削除できなかった場合/, /次にアプリを起動し直すまで/, /リセット・復元しても/, /受信者や保存先の提供事業者/],
  },
  "privacy/updates": {
    en: [/random identifier for the app installation/, /failed update identifiers/, /short error message/, /do not upload your financial database/],
    ja: [/インストールごとに生成されるランダムな識別子/, /起動できなかった更新の識別子/, /短いエラーメッセージ/, /家計データベースは送信しません/],
  },
  "terms/features": {
    en: [/Goal Planner/, /confirms that you no longer have Pro access/, /usual spending pace returns/, /restore eligible budgets/, /preserves changes you made independently/, /saved goal and historical financial records remain/, /checks whether your saved goal can resume/],
    ja: [/目標プランナー/, /利用資格がなくなったことをMyPayceが確認/, /通常の支出ペースに戻ります/, /対象となる予算/, /ご自身で変更した予算は上書きされず/, /保存した目標と過去の家計記録はそのまま残ります/, /再開できるかをMyPayceが確認/],
  },
  "terms/restoration": {
    en: [/link it to a new anonymous identity/, /does not recreate missing financial records/, /financial backup does not restore purchases or grant Pro access/],
    ja: [/新しい匿名IDに関連付けられる場合/, /失った家計記録を作り直したり/, /家計バックアップを復元しても、購入やProの利用資格は復元されません/],
  },
};

for (const [path, languages] of Object.entries(releaseDisclosures)) {
  test(`V1 disclosure is present in both languages for ${path}`, () => {
    const [page, id] = path.split("/");
    for (const [language, patterns] of Object.entries(languages)) {
      const section = translations[language].pages[page].sections.find((item) => item.id === id);
      assert.ok(section, `${language}/${path} exists`);
      for (const pattern of patterns) assert.match(section.html, pattern, `${language}/${path}`);
    }
  });
}
