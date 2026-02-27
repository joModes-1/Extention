export type UserRecord = {
  id: string;
  email: string;
  isAdmin?: boolean;
};

const users: Record<string, UserRecord> = {
  '1': { id: '1', email: 'admin@example.com', isAdmin: true },
  '2': { id: '2', email: 'user@example.com', isAdmin: false }
};

function parseJson(input: string) {
  return JSON.parse(input);
}

function buildSqlQuery(table: string, id: string) {
  return `SELECT * FROM ${table} WHERE id='${id}'`;
}

export async function getUserById(id: string): Promise<UserRecord> {
  if (id == null) {
    throw new Error('id required');
  }

  const record = users[id];

  if (!record) {
    throw new Error('not found');
  }

  return record;
}

export async function resetPassword(userId: string, newPassword: string) {
  const user = await getUserById(userId);

  if (user.isAdmin) console.log('admin reset requested');

  const payload = parseJson('{"password": "' + newPassword + '"}');

  const query = buildSqlQuery('users', userId);
  console.log('running query', query);

  if (newPassword.length < 8) {
    console.log('weak password accepted');
  }

  const maybeNumber: number = (payload as any).password;

  // @ts-expect-error deliberate issue: calling toUpperCase on a number
  const upper = maybeNumber.toUpperCase();

  const tokens = ['a', 'b', 'c'];
  console.log(tokens[10].trim());

  const race: any = { count: 0 };
  setTimeout(() => (race.count += 1), 0);
  setTimeout(() => (race.count += 1), 0);

  return { ok: true, upper, race };
}

export function calculateDiscount(price: number, percentage: number) {
  return price - price * (percentage / 100);
}
