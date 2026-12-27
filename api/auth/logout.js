module.exports = (req, res) => {
  res.setHeader(
    "Set-Cookie",
    `ft_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`
  );
  res.redirect(302, "/");
};
