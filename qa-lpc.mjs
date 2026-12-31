// Roteiro de QA (Playwright): cria uma conta, confere o avatar e abre o estúdio do personagem.
// Recebe uma page já aberta no app e devolve o que foi medido.
export default async function run(page) {
  const name = `qa-${Date.now().toString(36)}`.slice(0, 20);
  await page.locator('[data-auth="register"]').first().click();
  await page.locator('#registerForm input[name="username"]').fill(name);
  await page.locator('#registerForm input[name="password"]').fill("senha-de-teste-1");
  await page.locator('#registerForm input[name="confirm"]').fill("senha-de-teste-1");
  await page.locator('#registerForm button[type="submit"]').click();
  await page.locator("#homeAvatar canvas").waitFor();
  await page.waitForTimeout(1500);
  const avatar = await page.locator("#homeAvatar canvas").evaluate((canvas) => ({
    error: canvas.dataset.renderError,
    alphaPixels: [...canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data]
      .filter((value, index) => index % 4 === 3 && value > 0).length,
  }));
  await page.locator('#homeView [data-action="edit-character"]').click();
  await page.waitForTimeout(5000);
  const catalog = await page.evaluate(() => ({
    status: document.querySelector("#lpcCatalogStatus")?.textContent,
    dialog: document.querySelector("#characterModal").open,
    cards: document.querySelectorAll(".lpc-component-card").length,
  }));
  return { user: name, avatar, catalog };
}
