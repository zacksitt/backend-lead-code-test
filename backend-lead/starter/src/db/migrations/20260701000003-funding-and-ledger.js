'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('wallets', 'accrued_turnover', {
      type: Sequelize.DECIMAL(36, 18),
      allowNull: false,
      defaultValue: '0',
    });
    await queryInterface.addColumn('wallets', 'required_turnover', {
      type: Sequelize.DECIMAL(36, 18),
      allowNull: false,
      defaultValue: '0',
    });

    await queryInterface.sequelize.query(
      'ALTER TABLE wallets ADD CONSTRAINT wallets_balance_non_negative CHECK (balance >= 0)',
    );

    await queryInterface.createTable('funding_txs', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      member_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'members', key: 'id' },
      },
      wallet_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'wallets', key: 'id' },
      },
      type: { type: Sequelize.STRING, allowNull: false },
      status: { type: Sequelize.STRING, allowNull: false },
      amount: { type: Sequelize.DECIMAL(36, 18), allowNull: false },
      psp_ref: { type: Sequelize.STRING, allowNull: true, unique: true },
      turnover_multiplier: { type: Sequelize.INTEGER, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('now()') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('now()') },
    });

    await queryInterface.addIndex('funding_txs', ['member_id']);
    await queryInterface.addIndex('funding_txs', ['wallet_id']);
    await queryInterface.addIndex('funding_txs', ['type']);
    await queryInterface.addIndex('funding_txs', ['created_at']);

    await queryInterface.createTable('wallet_txs', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      wallet_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'wallets', key: 'id' },
      },
      type: { type: Sequelize.STRING, allowNull: false },
      // Signed: credits positive, debits negative. SUM(amount) reconstructs balance.
      amount: { type: Sequelize.DECIMAL(36, 18), allowNull: false },
      balance_after: { type: Sequelize.DECIMAL(36, 18), allowNull: false },
      funding_tx_id: {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: 'funding_txs', key: 'id' },
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('now()') },
    });

    await queryInterface.addIndex('wallet_txs', ['wallet_id', 'created_at']);
    await queryInterface.sequelize.query(`
      CREATE UNIQUE INDEX wallet_txs_funding_tx_id_type_unique
      ON wallet_txs (funding_tx_id, type)
      WHERE funding_tx_id IS NOT NULL
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP INDEX IF EXISTS wallet_txs_funding_tx_id_type_unique');
    await queryInterface.dropTable('wallet_txs');
    await queryInterface.dropTable('funding_txs');
    await queryInterface.sequelize.query(
      'ALTER TABLE wallets DROP CONSTRAINT IF EXISTS wallets_balance_non_negative',
    );
    await queryInterface.removeColumn('wallets', 'required_turnover');
    await queryInterface.removeColumn('wallets', 'accrued_turnover');
  },
};
