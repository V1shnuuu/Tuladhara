extern crate std;

use super::*;
use soroban_sdk::testutils::Address as _;

#[test]
fn binds_once_and_only_by_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let agent = EscrowAgentClient::new(&env, &env.register(EscrowAgent, (admin.clone(),)));
    let remittance = Address::generate(&env);
    assert_eq!(agent.try_bind(&remittance, &remittance), Err(Ok(Error::NotAdmin)));
    agent.bind(&admin, &remittance);
    assert_eq!(agent.remittance(), Some(remittance.clone()));
    assert_eq!(agent.try_bind(&admin, &remittance), Err(Ok(Error::AlreadyBound)));
}

#[test]
fn resolve_before_bind_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let agent = EscrowAgentClient::new(&env, &env.register(EscrowAgent, (Address::generate(&env),)));
    let any = Address::generate(&env);
    assert_eq!(
        agent.try_resolve(&any, &any, &Map::new(&env)),
        Err(Ok(Error::NotBound))
    );
}

#[test]
fn resolve_requires_the_remittance_signature() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let agent = EscrowAgentClient::new(&env, &env.register(EscrowAgent, (admin.clone(),)));
    env.mock_all_auths();
    agent.bind(&admin, &Address::generate(&env));
    env.set_auths(&[]);
    let any = Address::generate(&env);
    assert!(agent.try_resolve(&any, &any, &Map::new(&env)).is_err());
}
