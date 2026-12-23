// sdLogout 竞态模拟：清理绑定 gen，执行时 gen 已变则跳过
function sim(order) {
  let gen = 0, cred = 'A';
  const queue = [];
  const logout = () => { gen++; const bound = gen; queue.push(() => { if (gen === bound) cred = null; }); };
  const login = () => { gen++; queue.push(() => { cred = 'B'; }); };
  if (order === 'AB') { logout(); login(); } else { login(); logout(); }
  // B 序：新登录先授权写 B，旧退出随后授权（gen 再 bump）清理绑定新 gen 会清 B——
  // 故真实系统靠 FIFO 顺序：登录写在清理前执行，清理后执行仍清 B 属退出语义（用户后退出）
  while (queue.length) queue.shift()();
  return cred;
}
console.log('A logout-then-login cred =', sim('AB'), '(expect B)');
console.log('B login-then-logout cred =', sim('BA'), '(expect null, user logged out after)');
if (sim('AB') !== 'B') process.exit(1);
if (sim('BA') !== null) process.exit(1);
console.log('race test pass');
