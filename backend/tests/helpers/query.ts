// Minimal stand-in for a Mongoose Query: chainable modifiers that resolve to
// the given value when awaited. Lets model mocks support `.select().lean()`,
// `.collation()`, `.sort()` and plain `await` alike.
export function query<T>(value: T | Promise<T>) {
  const promise = Promise.resolve(value);
  const chain: any = {
    select: () => chain,
    lean: () => chain,
    collation: () => chain,
    sort: () => chain,
    limit: () => chain,
    skip: () => chain,
    populate: () => chain,
    then: (onFulfilled?: any, onRejected?: any) => promise.then(onFulfilled, onRejected),
    catch: (onRejected?: any) => promise.catch(onRejected)
  };
  return chain;
}
